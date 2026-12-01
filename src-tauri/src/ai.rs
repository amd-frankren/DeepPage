use std::{collections::HashMap, sync::Mutex, time::Duration};
use reqwest::{Client, Url};
use serde::Serialize;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    #[serde(rename_all = "camelCase")]
    Headers { status: u16, content_type: String },
    Chunk { data: Vec<u8> }, Done,
}
pub struct AiService { client: Client, jobs: Mutex<HashMap<String, CancellationToken>> }
impl AiService {
    pub fn new() -> Self {
        Self { client: Client::builder().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(90))
            .timeout(Duration::from_secs(240)).redirect(reqwest::redirect::Policy::none())
            .build().expect("Could not initialize AI HTTP client"), jobs: Mutex::new(HashMap::new()) }
    }
    pub fn cancel(&self, id: &str) { if let Some(token) = self.jobs.lock().unwrap().get(id) { token.cancel(); } }
    async fn run(&self, id: String, url: String, headers: HashMap<String, String>, body: String, emit: impl Fn(Event) -> Result<(), String>) -> Result<(), String> {
        let url = Url::parse(&url).map_err(|_| "AI 网关地址无效，请填写完整的 http:// 或 https:// 地址")?;
        if !["http", "https"].contains(&url.scheme()) || !url.username().is_empty() || url.password().is_some() {
            return Err("AI 网关地址无效，请填写完整的 http:// 或 https:// 地址".into());
        }
        if id.len() > 80 || body.len() > 2 * 1024 * 1024 { return Err("AI 请求过大".into()); }
        let mut request = self.client.post(url).body(body);
        for (name, value) in headers {
            if !["content-type", "authorization", "ocp-apim-subscription-key"].contains(&name.to_ascii_lowercase().as_str()) {
                return Err("Unsupported AI request header".into());
            }
            request = request.header(name, value);
        }
        let token = CancellationToken::new();
        { let mut jobs = self.jobs.lock().unwrap();
            if jobs.len() >= 16 || jobs.contains_key(&id) { return Err("AI 请求过多，请稍后重试".into()); }
            jobs.insert(id.clone(), token.clone());
        }
        let work = async {
            let mut response = request.send().await.map_err(network_error)?;
            let status = response.status().as_u16();
            let content_type = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("text/event-stream").to_string();
            emit(Event::Headers { status, content_type })?;
            let mut size = 0usize;
            while let Some(chunk) = response.chunk().await.map_err(network_error)? {
                size += chunk.len();
                if size > 32 * 1024 * 1024 { return Err("AI 网关响应过大".into()); }
                emit(Event::Chunk { data: chunk.to_vec() })?;
            }
            emit(Event::Done)
        };
        let result = tokio::select! { biased;
            _ = token.cancelled() => Err("AI 请求已停止".into()),
            result = work => result,
        };
        self.jobs.lock().unwrap().remove(&id);
        result
    }
}
fn network_error(error: reqwest::Error) -> String {
    let category = if error.is_timeout() { "AI 网关请求超时，请检查网络或稍后重试" }
        else if error.is_connect() { "无法建立 AI 网关连接，请检查网络、VPN、系统代理或证书" }
        else { "AI 网关传输中断，请检查网络后重试" };
    format!("{category}：{}", error.without_url())
}
#[tauri::command]
pub async fn ai_request(service: tauri::State<'_, AiService>, request_id: String, url: String, headers: HashMap<String, String>, body: String, events: tauri::ipc::Channel<Event>) -> Result<(), String> {
    service.run(request_id, url, headers, body, |event| events.send(event).map_err(|_| "AI response receiver closed".to_string())).await
}
#[tauri::command]
pub fn cancel_ai_request(service: tauri::State<'_, AiService>, request_id: String) { service.cancel(&request_id); }

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpListener, sync::{Arc, atomic::{AtomicBool, Ordering}}};
    fn server(status: &str, body: &str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap(); let url = format!("http://{}/chat/completions", listener.local_addr().unwrap());
        let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        let task = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap(); socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut bytes = Vec::new(); let mut buf = [0; 4096];
            loop {
                let n = socket.read(&mut buf).unwrap(); if n == 0 { break; } bytes.extend_from_slice(&buf[..n]);
                if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    let text = String::from_utf8_lossy(&bytes[..end]);
                    let length: usize = text.lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                    if bytes.len() >= end + 4 + length { break; }
                }
            }
            socket.write_all(response.as_bytes()).unwrap(); String::from_utf8(bytes).unwrap()
        });
        (url, task)
    }
    #[tokio::test] async fn streams_without_cors_and_preserves_auth_and_body() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"中文\"}}]}\n\ndata: [DONE]\n\n";
        let (url, task) = server("200 OK", body); let service = AiService::new();
        let events = Mutex::new(Vec::new());
        service.run("stream".into(), url, HashMap::from([("Ocp-Apim-Subscription-Key".into(), "test-only".into())]), "{\"stream\":true}".into(), |event| { events.lock().unwrap().push(event); Ok(()) }).await.unwrap();
        let request = task.join().unwrap(); assert!(request.contains("test-only")); assert!(request.contains("{\"stream\":true}"));
        let events = events.lock().unwrap(); assert!(matches!(events.first(), Some(Event::Headers { status: 200, .. })));
        let bytes: Vec<u8> = events.iter().filter_map(|e| if let Event::Chunk { data } = e { Some(data.clone()) } else { None }).flatten().collect();
        assert_eq!(String::from_utf8(bytes).unwrap(), body); assert!(matches!(events.last(), Some(Event::Done)));
        assert!(service.jobs.lock().unwrap().is_empty());
    }
    #[tokio::test] async fn exposes_http_status_and_cancellation_cleans_up() {
        let (url, task) = server("401 Unauthorized", "bad key"); let service = Arc::new(AiService::new()); let seen = AtomicBool::new(false);
        service.run("status".into(), url, HashMap::new(), "{}".into(), |event| { if let Event::Headers { status, .. } = event { assert_eq!(status, 401); seen.store(true, Ordering::SeqCst); } Ok(()) }).await.unwrap();
        task.join().unwrap(); assert!(seen.load(Ordering::SeqCst));
        let token = CancellationToken::new(); service.jobs.lock().unwrap().insert("cancel".into(), token.clone()); service.cancel("cancel"); assert!(token.is_cancelled()); service.jobs.lock().unwrap().clear();
    }
    #[tokio::test] async fn cancellation_interrupts_a_waiting_network_response() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap(); let url = format!("http://{}/chat/completions", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap(); let mut data = [0; 4096]; socket.read(&mut data).unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 100\r\n\r\n").unwrap();
            std::thread::sleep(Duration::from_millis(200));
        });
        let service = AiService::new();
        let result = service.run("running".into(), url, HashMap::new(), "{}".into(), |event| {
            if matches!(event, Event::Headers { .. }) { service.cancel("running"); } Ok(())
        }).await;
        assert!(result.unwrap_err().contains("已停止")); assert!(service.jobs.lock().unwrap().is_empty()); server.join().unwrap();
    }
}
