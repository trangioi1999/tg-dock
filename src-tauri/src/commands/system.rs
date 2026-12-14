use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tg_dock_core::models::{UiError, UiErrorKind};
use tg_dock_core::url_policy::is_allowed_external_url;
use ts_rs::TS;

use super::ui_error;
use crate::state::AppState;
use crate::updater::{self, UpdateStatus};

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub config_path: String,
    pub log_path: String,
}

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: tg_dock_core::VERSION.to_string(),
        os: std::env::consts::OS.to_string(),
        config_path: state.paths.config_file.display().to_string(),
        log_path: state.paths.log_file.display().to_string(),
    }
}

/// Open a link in the browser, only on the configured Jira / GitLab hosts.
#[tauri::command]
pub fn open_url(app: AppHandle, state: State<'_, AppState>, url: String) -> Result<(), UiError> {
    if !is_allowed_external_url(&url, &state.allowed_url_bases()) {
        (state.log)(&format!("[open_url] refused {url}"));
        return Err(ui_error(
            UiErrorKind::Forbidden,
            "Chỉ mở được link tới Jira hoặc GitLab đã cấu hình.",
        ));
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| ui_error(UiErrorKind::Http, format!("Không mở được trình duyệt: {e}")))
}

/// Where the app stands on updates (see `updater`).
#[tauri::command]
pub fn update_status(app: AppHandle) -> UpdateStatus {
    updater::status(&app)
}

/// Look for a new version now.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> UpdateStatus {
    updater::check(&app, true).await
}

/// Download, verify and install the new version, then restart. Returns only on failure.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), UiError> {
    updater::install(&app)
        .await
        .map_err(|e| ui_error(UiErrorKind::Http, e))
}
