use serde_json::Value;
use tauri::State;
use tg_dock_core::board::ConnectionCheck;
use tg_dock_core::http::to_ui_error;
use tg_dock_core::models::{SourceId, UiError, UiErrorKind};
use tg_dock_core::options::{list_boards, list_projects, BoardOption, ProjectOption};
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
pub fn settings_patch(state: State<'_, AppState>, patch: Value) -> PatchResult {
    let (result, active) = state.patch_settings(&patch);
    reload(&state, active);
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
