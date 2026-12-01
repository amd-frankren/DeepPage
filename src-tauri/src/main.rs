#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use tauri::{Emitter, Manager};
mod machine;
mod ai;
mod local_update;

#[tauri::command]
async fn machine_translate(service: tauri::State<'_, machine::MachineService>, request_id: String, text: String) -> Result<String, String> {
    service.translate(request_id, text).await
}

#[tauri::command]
fn cancel_machine_translation(service: tauri::State<'_, machine::MachineService>, request_id: String) { service.cancel(&request_id); }

fn pdf_paths(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|arg| PathBuf::from(arg).extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("pdf"))).collect()
}

#[tauri::command]
async fn choose_pdf(language: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (title, kind) = match language.as_deref() {
            Some("zh-CN") => ("打开 PDF 文档", "PDF 文档"),
            Some("zh-TW") => ("開啟 PDF 文件", "PDF 文件"),
            _ => ("Open PDF document", "PDF document"),
        };
        rfd::FileDialog::new().set_title(title).add_filter(kind, &["pdf"]).pick_file()
            .map(|path| path.to_string_lossy().into_owned())
    }).await.map_err(|err| err.to_string())
}

#[tauri::command]
async fn read_pdf(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        if !path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
            return Err("只能打开 PDF 文件".to_string());
        }
        let mut file = std::fs::File::open(&path).map_err(|_| "无法打开文件，请检查文件是否存在以及访问权限".to_string())?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        if len > 512 * 1024 * 1024 { return Err("当前版本支持最大 512 MB 的 PDF 文件".to_string()); }
        use std::io::Read;
        let mut bytes = Vec::with_capacity(len as usize);
        file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if !bytes.windows(5).take(1024).any(|b| b == b"%PDF-") {
            return Err("该文件不是有效的 PDF 文档".to_string());
        }
        Ok(tauri::ipc::Response::new(bytes))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn startup_files() -> Vec<String> { pdf_paths(std::env::args().skip(1)) }

fn main() {
    tauri::Builder::default()
        .manage(machine::MachineService::new())
        .manage(ai::AiService::new())
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                let _ = window.emit("open-files", pdf_paths(args.into_iter().skip(1)));
            }
        }))
        .invoke_handler(tauri::generate_handler![choose_pdf, read_pdf, startup_files, machine_translate, cancel_machine_translation,
            local_update::local_update_config, local_update::local_update_status, local_update::save_local_update_config,
            local_update::choose_update_directory, local_update::install_local_update, ai::ai_request, ai::cancel_ai_request])
        .run(tauri::generate_context!())
        .expect("无法启动 DeepPage");
}
