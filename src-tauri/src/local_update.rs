use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}};
use tauri::Manager;

#[derive(Clone, Deserialize, Serialize)]
pub struct BuildInfo { pub id: String, pub timestamp: u64 }
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Config { pub enabled: bool, pub directory: String }
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub product: String, pub target: String, pub version: String, pub build: BuildInfo,
    pub installer: String, pub sha256: String, pub size: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status { pub config: Config, pub current_version: String, pub current_build: BuildInfo, pub available: Option<Release> }
fn current() -> BuildInfo { serde_json::from_str(include_str!("../build-info.json")).expect("invalid build metadata") }
fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("local-update.json"))
}
fn load_config(app: &tauri::AppHandle) -> Result<Config, String> {
    let path = config_path(app)?;
    if path.exists() { return serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string()); }
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
        .unwrap_or(app.path().local_data_dir().map_err(|e| e.to_string())?);
    Ok(Config { enabled: true, directory: base.join("DeepPage").join("updates").to_string_lossy().into_owned() })
}
fn validate(release: &Release) -> Result<(), String> {
    let version = semver::Version::parse(&release.version).map_err(|_| "Invalid update version")?;
    let file = Path::new(&release.installer);
    if release.product != "DeepPage" || release.target != "windows-x86_64" || !version.pre.is_empty()
        || release.installer.contains(['/', '\\', ':']) || file.file_name().and_then(|s| s.to_str()) != Some(&release.installer)
        || !release.installer.ends_with("-setup.exe") || release.size == 0 || release.size > 512 * 1024 * 1024
        || release.sha256.len() != 64 || !release.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || release.build.id.len() != 64 || !release.build.id.bytes().all(|b| b.is_ascii_hexdigit()) || release.build.timestamp == 0 {
        return Err("Invalid local update manifest".into());
    }
    Ok(())
}
fn newer(release: &Release, version: &str, build: &BuildInfo) -> bool {
    let Ok(remote) = semver::Version::parse(&release.version) else { return false; };
    let Ok(local) = semver::Version::parse(version) else { return false; };
    remote > local || (remote == local && release.build.id != build.id && release.build.timestamp > build.timestamp)
}
fn read_release(directory: &Path, version: &str, build: &BuildInfo) -> Result<Option<Release>, String> {
    let path = directory.join("latest.json");
    let bytes = match fs::File::open(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
        Ok(file) => { let mut bytes = Vec::new(); file.take(16385).read_to_end(&mut bytes).map_err(|e| e.to_string())?; bytes }
    };
    if bytes.len() > 16384 { return Err("Local update manifest is too large".into()); }
    let release: Release = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    validate(&release)?;
    if !newer(&release, version, build) { return Ok(None); }
    if fs::metadata(directory.join(&release.installer)).map_err(|e| e.to_string())?.len() != release.size {
        return Err("Update installer is incomplete".into());
    }
    Ok(Some(release))
}
fn stage(directory: &Path, cache: &Path, release: &Release) -> Result<PathBuf, String> {
    validate(release)?;
    fs::create_dir_all(cache).map_err(|e| e.to_string())?;
    // A unique, privately staged copy is verified before execution; later publishes cannot replace it.
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let destination = cache.join(format!("DeepPage-{}-{nonce}-setup.exe", std::process::id()));
    let result = (|| {
        let mut input = fs::File::open(directory.join(&release.installer)).map_err(|e| e.to_string())?;
        if input.metadata().map_err(|e| e.to_string())?.len() != release.size { return Err("Update installer size mismatch".into()); }
        let mut output = fs::OpenOptions::new().write(true).create_new(true).open(&destination).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new(); let mut buffer = [0u8; 65536]; let mut size = 0;
        loop {
            let n = input.read(&mut buffer).map_err(|e| e.to_string())?;
            if n == 0 { break; }
            size += n as u64;
            if size > release.size { return Err("Update installer size mismatch".into()); }
            hash.update(&buffer[..n]); output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
        }
        output.sync_all().map_err(|e| e.to_string())?;
        if size != release.size || format!("{:x}", hash.finalize()) != release.sha256.to_ascii_lowercase() {
            return Err("Update checksum mismatch; rebuild or republish the installer".into());
        }
        Ok(destination.clone())
    })();
    if result.is_err() { let _ = fs::remove_file(&destination); }
    result
}
#[tauri::command]
pub async fn local_update_status(app: tauri::AppHandle) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let config = load_config(&app)?;
        let current_version = app.package_info().version.to_string(); let current_build = current();
        let available = read_release(Path::new(&config.directory), &current_version, &current_build)?;
        Ok(Status { config, current_version, current_build, available })
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn local_update_config(app: tauri::AppHandle) -> Result<Config, String> { load_config(&app) }
#[tauri::command]
pub fn save_local_update_config(app: tauri::AppHandle, config: Config) -> Result<Config, String> {
    if !Path::new(&config.directory).is_absolute() { return Err("Choose an absolute update directory".into()); }
    let path = config_path(&app)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let temporary = path.with_extension("tmp");
    fs::write(&temporary, serde_json::to_vec(&config).unwrap()).map_err(|e| e.to_string())?;
    fs::rename(temporary, path).map_err(|e| e.to_string())?;
    Ok(config)
}
#[tauri::command]
pub async fn choose_update_directory() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_folder().map(|p| p.to_string_lossy().into_owned()))
        .await.map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn install_local_update(app: tauri::AppHandle, expected_build: String) -> Result<(), String> {
    let worker = app.clone();
    let installer = tauri::async_runtime::spawn_blocking(move || {
        let config = load_config(&worker)?;
        let release = read_release(Path::new(&config.directory), &worker.package_info().version.to_string(), &current())?
            .ok_or("No newer local build is available")?;
        if release.build.id != expected_build { return Err("Update changed; check for updates again".into()); }
        stage(Path::new(&config.directory), &worker.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates"), &release)
    }).await.map_err(|e| e.to_string())??;
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        // Show the normal installer. Only exit after it has successfully started.
        std::process::Command::new(installer).creation_flags(0x08000000).spawn().map_err(|e| e.to_string())?;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(windows))] { let _ = installer; Err("Local updates currently support Windows only".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn release() -> Release { Release { product: "DeepPage".into(), target: "windows-x86_64".into(), version: "0.5.0".into(), build: BuildInfo { id: "a".repeat(64), timestamp: 20 }, installer: "DeepPage-test-setup.exe".into(), sha256: format!("{:x}", Sha256::digest(b"test installer")), size: 14 } }
    #[test] fn versions_and_rebuilds() {
        let r = release(); let b = BuildInfo { id: "b".repeat(64), timestamp: 10 };
        assert!(newer(&r, "0.4.0", &b)); assert!(newer(&r, "0.5.0", &b));
        assert!(!newer(&r, "0.6.0", &b)); assert!(!newer(&r, "0.5.0", &r.build));
        assert!(!newer(&r, "0.5.0", &BuildInfo { id: b.id, timestamp: 30 }));
    }
    #[test] fn invalid_paths_and_metadata() {
        for path in ["../evil-setup.exe", "C:\\evil-setup.exe", "folder/evil-setup.exe", "evil.cmd"] {
            let mut r = release(); r.installer = path.into(); assert!(validate(&r).is_err());
        }
        let mut r = release(); r.target = "windows-aarch64".into(); assert!(validate(&r).is_err());
    }
    #[test] fn stage_verifies_and_freezes_bytes() {
        let root = std::env::temp_dir().join(format!("deeppage-update-test-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap(); let r = release();
        fs::write(root.join(&r.installer), b"test installer").unwrap();
        let staged = stage(&root, &root.join("cache"), &r).unwrap();
        fs::write(root.join(&r.installer), b"bad! installer").unwrap();
        assert_eq!(fs::read(staged).unwrap(), b"test installer");
        assert!(stage(&root, &root.join("cache"), &r).is_err());
        fs::write(root.join("latest.json"), serde_json::to_vec(&r).unwrap()).unwrap();
        assert!(read_release(&root, "0.4.0", &BuildInfo { id: "old".into(), timestamp: 0 }).unwrap().is_some());
        // Each removed path is a fixed, test-owned child of the process-specific temporary directory.
        fs::remove_dir_all(root).unwrap();
    }
}
