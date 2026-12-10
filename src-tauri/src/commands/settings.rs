use serde_json::Value;
use tauri::State;
use tg_dock_core::board::ConnectionCheck;
use tg_dock_core::gitlab::deploy::{detect_tag_prefixes, TagGuess};
use tg_dock_core::http::to_ui_error;
use tg_dock_core::models::{SourceCheck, SourceId, UiError, UiErrorKind};
use tg_dock_core::options::{
    check_sources, list_boards, list_projects, BoardOption, ProjectOption,
};
use tg_dock_core::secrets::TokenKind;
use tokio_util::sync::CancellationToken;

use super::ui_error;
use crate::state::{AppState, PatchResult, SettingsView};

fn reload(state: &AppState, sources: Vec<SourceId>) {
    if sources.is_empty() {
        return;
    }
    let board = state.board.clone();
    tauri::async_runtime::spawn(async move { board.refresh(&sources).await });
}

fn token_kind(source: &str) -> Result<TokenKind, UiError> {
    TokenKind::parse(source).ok_or_else(|| {
        ui_error(
            UiErrorKind::Config,
            format!("Nguồn token không hợp lệ: {source}"),
        )
    })
}

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> SettingsView {
    state.settings_view()
}

#[tauri::command]
pub fn settings_patch(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    patch: Value,
) -> PatchResult {
    let (result, active) = state.patch_settings(&patch);
    reload(&state, active);
    crate::system::apply_config(&app);
    result
}

/// The token is sent once and never returned.
#[tauri::command]
pub fn token_set(state: State<'_, AppState>, source: String, token: String) -> Result<(), UiError> {
    let active = state
        .set_token(token_kind(&source)?, Some(&token))
        .map_err(|m| ui_error(UiErrorKind::Config, m))?;
    reload(&state, active);
    Ok(())
}

#[tauri::command]
pub fn token_clear(state: State<'_, AppState>, source: String) -> Result<(), UiError> {
    let active = state
        .set_token(token_kind(&source)?, None)
        .map_err(|m| ui_error(UiErrorKind::Config, m))?;
    reload(&state, active);
    Ok(())
}

#[tauri::command]
pub async fn connection_test(state: State<'_, AppState>) -> Result<Vec<ConnectionCheck>, UiError> {
    Ok(state.board.test_connection().await)
}

#[tauri::command]
pub async fn jira_boards(state: State<'_, AppState>) -> Result<Vec<BoardOption>, UiError> {
    let client = state.board.jira_for_actions()?;
    list_boards(&client, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))
}

#[tauri::command]
pub async fn gitlab_projects(
    state: State<'_, AppState>,
    group_ids: Vec<String>,
) -> Result<Vec<ProjectOption>, UiError> {
    let client = state.board.gitlab_for_actions()?;
    list_projects(&client, &group_ids, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "GitLab", state.board.timeout()))
}

/// Can GitLab read each group and project of Settings → GitLab? (Failing ones show in red.)
#[tauri::command]
pub async fn gitlab_check_sources(
    state: State<'_, AppState>,
    group_ids: Vec<String>,
    project_ids: Vec<String>,
) -> Result<Vec<SourceCheck>, UiError> {
    let client = state.board.gitlab_for_actions()?;
    check_sources(&client, &group_ids, &project_ids, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "GitLab", state.board.timeout()))
}

/// Guess the tag prefix of each project from its newest tags (setup and Settings → Deploy).
#[tauri::command]
pub async fn deploy_detect_prefixes(
    state: State<'_, AppState>,
    projects: Vec<String>,
) -> Result<Vec<TagGuess>, UiError> {
    let client = state.board.gitlab_for_actions()?;
    Ok(detect_tag_prefixes(&client, &projects, &CancellationToken::new()).await)
}

#[derive(Debug, Clone, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportResult {
    /// Setting keys taken from TaskPilot.
    pub imported: Vec<String>,
    /// The settings.json files read.
    pub files: Vec<String>,
    pub errors: Vec<String>,
}

/// Copy TaskPilot's settings from VS Code / Kiro (tokens cannot be imported: they are encrypted by the IDE).
/// "Nhập từ file…": a TG Dock `config.json` replaces the config; a VS Code / Kiro
/// `settings.json` with TaskPilot keys is applied like `import_taskpilot`. `None` when cancelled.
#[tauri::command]
pub async fn config_import_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<ImportResult>, UiError> {
    use tauri_plugin_dialog::DialogExt;
    use tg_dock_core::config::import::{read_import_file, FileImport};
    let picker = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("JSON", &["json"])
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok())
    })
    .await
    .map_err(|e| ui_error(UiErrorKind::Http, format!("Tác vụ nền lỗi: {e}")))?;
    let Some(path) = path else { return Ok(None) };
    let text = std::fs::read_to_string(&path).map_err(|e| {
        ui_error(
            UiErrorKind::Config,
            format!("Không đọc được {}: {e}", path.display()),
        )
    })?;
    let file = path.display().to_string();
    let result = match read_import_file(&text).map_err(|m| ui_error(UiErrorKind::Config, m))? {
        FileImport::TgDock(config) => {
            use tg_dock_core::config::share::fit_imported;
            use tg_dock_core::repos::expand_home;
            // A teammate's file: keep this machine's Jira email and only the repo folders it has.
            let (config, notes) =
                fit_imported(*config, &state.config(), |p| expand_home(p).is_dir());
            let active = state
                .replace_config(config)
                .map_err(|m| ui_error(UiErrorKind::Config, m))?;
            reload(&state, active);
            let mut errors = Vec::new();
            if !notes.missing_repos.is_empty() {
                errors.push(format!(
                    "{} thư mục repo trong file không có trên máy này ({}). Thêm lại ở Cài đặt → Local repos.",
                    notes.missing_repos.len(),
                    notes
                        .missing_repos
                        .iter()
                        .map(|r| r.project.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                ));
            }
            ImportResult {
                imported: vec!["config.json".to_string()],
                files: vec![file],
                errors,
            }
        }
        FileImport::TaskPilot(patch) => {
            let imported: Vec<String> = patch.values.keys().cloned().collect();
            let mut errors = patch.errors;
            if !imported.is_empty() {
                let (r, active) = state.patch_settings(&Value::Object(patch.values));
                errors.extend(r.errors);
                reload(&state, active);
            }
            ImportResult {
                imported,
                files: vec![file],
                errors,
            }
        }
    };
    crate::system::apply_config(&app);
    Ok(Some(result))
}

/// "Export for teammates": the whole config without tokens or the Jira email, to a file the user
/// picks. Returns the path, `None` when cancelled.
#[tauri::command]
pub async fn config_export_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, UiError> {
    use tauri_plugin_dialog::DialogExt;
    use tg_dock_core::config::share::export_shared;
    let picker = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("JSON", &["json"])
            .set_file_name("tg-dock-config.json")
            .blocking_save_file()
            .and_then(|p| p.into_path().ok())
    })
    .await
    .map_err(|e| ui_error(UiErrorKind::Http, format!("Tác vụ nền lỗi: {e}")))?;
    let Some(path) = path else { return Ok(None) };
    let value = export_shared(
        &state.config(),
        &chrono::Local::now().to_rfc3339(),
        env!("CARGO_PKG_VERSION"),
    );
    let text = serde_json::to_string_pretty(&value)
        .map_err(|e| ui_error(UiErrorKind::Config, format!("Không tạo được file: {e}")))?;
    std::fs::write(&path, text).map_err(|e| {
        ui_error(
            UiErrorKind::Config,
            format!("Không ghi được {}: {e}", path.display()),
        )
    })?;
    (state.log)(&format!("[settings] config exported to {}", path.display()));
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
pub async fn import_taskpilot(state: State<'_, AppState>) -> Result<ImportResult, UiError> {
    use tg_dock_core::config::import::{import_from_files, settings_candidates};
    use tg_dock_core::repos::home_dir;
    let home = home_dir()
        .ok_or_else(|| ui_error(UiErrorKind::Config, "Không xác định được thư mục home."))?;
    let appdata = std::env::var_os("APPDATA").map(std::path::PathBuf::from);
    let paths = settings_candidates(&home, appdata.as_deref());
    let (patch, files) = tauri::async_runtime::spawn_blocking(move || import_from_files(&paths))
        .await
        .map_err(|e| ui_error(UiErrorKind::Http, format!("Tác vụ nền lỗi: {e}")))?;
    if files.is_empty() {
        return Ok(ImportResult {
            imported: Vec::new(),
            files,
            errors: vec![
                "Không thấy cài đặt TaskPilot trong settings.json của VS Code hay Kiro."
                    .to_string(),
            ],
        });
    }
    let imported: Vec<String> = patch.values.keys().cloned().collect();
    let mut errors = patch.errors;
    if !imported.is_empty() {
        let (result, active) = state.patch_settings(&Value::Object(patch.values));
        errors.extend(result.errors);
        reload(&state, active);
    }
    (state.log)(&format!(
        "[import] {} keys from {} files",
        imported.len(),
        files.len()
    ));
    Ok(ImportResult {
        imported,
        files,
        errors,
    })
}
