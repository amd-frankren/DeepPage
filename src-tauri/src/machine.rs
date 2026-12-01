use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};
use reqwest::Client;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

const BING: &str = "https://cn.bing.com";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0";

struct BingSession { key: String, token: String, ig: String, fetched: Instant }
#[derive(Default)]
struct Session { bing: Option<BingSession>, failures: HashMap<&'static str, (Instant, String)> }

pub struct MachineService {
    client: Client,
    session: tokio::sync::Mutex<Session>,
    jobs: Mutex<HashMap<String, CancellationToken>>,
}

impl MachineService {
    pub fn new() -> Self {
        Self {
            client: Client::builder().cookie_store(true).user_agent(USER_AGENT)
                .connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(15))
                .build().expect("Could not initialize the translation HTTP client"),
            session: tokio::sync::Mutex::new(Session::default()), jobs: Mutex::new(HashMap::new()),
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(token) = self.jobs.lock().unwrap().get(id) { token.cancel(); }
    }

    pub async fn translate(&self, id: String, text: String) -> Result<String, String> {
        if text.trim().is_empty() { return Ok(String::new()); }
        if text.chars().count() > 5000 || id.len() > 80 { return Err("Translation request is too large".into()); }
        let cancel = CancellationToken::new();
        {
            let mut jobs = self.jobs.lock().unwrap();
            if jobs.len() >= 16 || jobs.contains_key(&id) { return Err("Too many translation requests; please retry shortly".into()); }
            jobs.insert(id.clone(), cancel.clone());
        }
        let result = tokio::select! {
            _ = cancel.cancelled() => Err("Translation cancelled".into()),
            result = tokio::time::timeout(Duration::from_secs(50), self.perform(&text)) => {
                result.unwrap_or_else(|_| Err("Translation timed out; check your network or proxy settings".into()))
            }
        };
        self.jobs.lock().unwrap().remove(&id);
        result
    }

    async fn perform(&self, text: &str) -> Result<String, String> {
        // Reuse cookies and credentials and serialize requests to avoid a burst of per-paragraph calls.
        let mut session = self.session.lock().await;
        let mut errors = Vec::new();
        for provider in ["Bing", "Google", "MyMemory"] {
            if let Some((at, message)) = session.failures.get(provider) {
                let cooldown = if message.contains("429") { 60 } else { 5 };
                if at.elapsed() < Duration::from_secs(cooldown) { errors.push(message.clone()); continue; }
            }
            let result = match provider {
                "Bing" => self.bing(text, &mut session).await,
                "Google" => self.google(text).await,
                _ => self.my_memory(text).await,
            };
            match result {
                Ok(value) if !value.trim().is_empty() => { session.failures.remove(provider); return Ok(value); }
                result => {
                    let message = format!("{}: {}", provider, result.err().unwrap_or_else(|| "empty response".into()));
                    session.failures.insert(provider, (Instant::now(), message.clone()));
                    errors.push(message);
                }
            }
        }
        Err(format!("Machine translation is unavailable. {}. Please check network/proxy settings or retry after the service rate limit resets.", errors.join("; ")))
    }

    async fn bing(&self, text: &str, session: &mut Session) -> Result<String, String> {
        if session.bing.as_ref().is_none_or(|token| token.fetched.elapsed() > Duration::from_secs(15 * 60)) {
            let response = self.client.get(format!("{BING}/translator")).send().await.map_err(network_error)?;
            let html = response.error_for_status().map_err(network_error)?.text().await.map_err(network_error)?;
            session.bing = Some(parse_session(&html)?);
        }
        let auth = session.bing.as_ref().unwrap();
        let response = self.client.post(format!("{BING}/ttranslatev3"))
            .query(&[("isVertical", "1"), ("IG", auth.ig.as_str()), ("IID", "translator.5028.1")])
            .header("Origin", BING).header("Referer", format!("{BING}/translator")).header("Accept", "application/json")
            .form(&[("fromLang", "auto-detect"), ("to", "zh-Hans"), ("text", text), ("token", auth.token.as_str()), ("key", auth.key.as_str()), ("tryFetchingGenderDebiasedTranslations", "true")])
            .send().await.map_err(network_error)?;
        let status = response.status();
        if !status.is_success() { session.bing = None; return Err(format!("HTTP {status}")); }
        let value: Value = response.json().await.map_err(|_| "invalid/empty service response".to_string())?;
        let result = value.pointer("/0/translations/0/text").and_then(Value::as_str).filter(|value| !value.trim().is_empty());
        if let Some(value) = result { return Ok(value.to_owned()); }
        session.bing = None;
        Err(format!("service error {}", value.get("statusCode").unwrap_or(&Value::Null)))
    }

    async fn google(&self, text: &str) -> Result<String, String> {
        let response = self.client.get("https://translate.googleapis.com/translate_a/single")
            .query(&[("client", "gtx"), ("sl", "auto"), ("tl", "zh-CN"), ("dt", "t"), ("q", text)])
            .send().await.map_err(network_error)?.error_for_status().map_err(network_error)?;
        let value: Value = response.json().await.map_err(network_error)?;
        let parts = value.get(0).and_then(Value::as_array).ok_or("invalid response")?;
        Ok(parts.iter().filter_map(|part| part.get(0).and_then(Value::as_str)).collect::<Vec<_>>().join(""))
    }

    async fn my_memory(&self, text: &str) -> Result<String, String> {
        let mut output = String::new();
        let mut remaining = text;
        while !remaining.is_empty() {
            let mut end = remaining.len().min(450);
            while !remaining.is_char_boundary(end) { end -= 1; }
            output.push_str(&self.my_memory_part(&remaining[..end]).await?);
            remaining = &remaining[end..];
        }
        Ok(output)
    }

    async fn my_memory_part(&self, text: &str) -> Result<String, String> {
        let response = self.client.get("https://api.mymemory.translated.net/get")
            .query(&[("langpair", "en|zh-CN"), ("q", text)])
            .send().await.map_err(network_error)?.error_for_status().map_err(network_error)?;
        let value: Value = response.json().await.map_err(network_error)?;
        if value.get("responseStatus").and_then(Value::as_u64) != Some(200) { return Err("quota exceeded or service rejected the request".into()); }
        value.pointer("/responseData/translatedText").and_then(Value::as_str).map(str::to_owned).ok_or("invalid response".into())
    }
}

fn network_error(error: reqwest::Error) -> String {
    // Do not include URLs carrying document text in errors or logs.
    if let Some(status) = error.status() { format!("HTTP {status}") }
    else if error.is_timeout() { "connection timed out".into() }
    else if error.is_connect() { "connection/TLS/proxy error".into() }
    else { "network or response error".into() }
}

fn parse_session(html: &str) -> Result<BingSession, String> {
    let value = html.split("params_AbusePreventionHelper").nth(1).and_then(|value| value.split_once('=').map(|(_, value)| value.trim_start())).ok_or("could not initialize the translation session")?;
    let end = value.find(']').ok_or("invalid session metadata")?;
    let parts: Value = serde_json::from_str(&value[..=end]).map_err(|_| "invalid session metadata")?;
    let key = parts.get(0).filter(|key| key.is_number() || key.is_string()).ok_or("missing session key")?;
    let token = parts.get(1).and_then(Value::as_str).ok_or("missing session token")?;
    let ig = html.split("IG:\"").nth(1).and_then(|value| value.split('"').next()).filter(|value| !value.is_empty()).ok_or("missing session identifier")?;
    Ok(BingSession { key: key.as_str().map(str::to_owned).unwrap_or_else(|| key.to_string()), token: token.into(), ig: ig.into(), fetched: Instant::now() })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_parser_accepts_numeric_and_string_keys_and_rejects_bad_pages() {
        for key in ["12345", "\"12345\""] {
            let html = format!("IG:\"session-id\"; var params_AbusePreventionHelper = [{key},\"test-token\",3600000];");
            let session = parse_session(&html).unwrap();
            assert_eq!(session.key, "12345"); assert_eq!(session.ig, "session-id");
        }
        assert!(parse_session("<html>service unavailable</html>").is_err());
    }
    #[tokio::test]
    #[ignore = "Opt-in live network test; sends only a fixed, non-sensitive sample"]
    async fn live_translation_sample() {
        let service = MachineService::new();
        let result = service.translate("live-sample".into(), "Good morning".into()).await.unwrap();
        assert!(result.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)), "Expected a Chinese translation");
        println!("Live translation: Good morning -> {result}");
    }
}
