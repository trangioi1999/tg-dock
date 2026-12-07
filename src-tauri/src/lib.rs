use serde::Serialize;

/// Basic information about the running app. Temporary home; moves to
/// `commands/system.rs` in M3.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: tg_dock_core::VERSION.to_string(),
        os: std::env::consts::OS.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_info])
        .run(tauri::generate_context!())
        .expect("error while running tg-dock");
}
