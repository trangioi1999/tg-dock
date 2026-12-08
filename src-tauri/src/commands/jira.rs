//! Jira status changes (stories, epics and any other issue).

use tauri::State;
use tg_dock_core::http::to_ui_error;
use tg_dock_core::jira::status::{list_transitions, transition_issue, JiraTransition};
use tg_dock_core::models::{SourceId, UiError, UiErrorKind};
use tokio_util::sync::CancellationToken;

use super::ui_error;
use crate::state::AppState;

#[tauri::command]
pub async fn jira_transitions(
    state: State<'_, AppState>,
    key: String,
) -> Result<Vec<JiraTransition>, UiError> {
    let client = state.board.jira_for_actions()?;
    list_transitions(&client, &key, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))
}

/// Move `key` to another status, then reload tasks and the sprint so the new status shows.
#[tauri::command]
pub async fn jira_transition(
    state: State<'_, AppState>,
    key: String,
    transition_id: String,
) -> Result<JiraTransition, UiError> {
    let client = state.board.jira_for_actions()?;
    let moved = transition_issue(&client, &key, &transition_id, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))?
        .ok_or_else(|| {
            ui_error(
                UiErrorKind::Conflict,
                format!("{key} không còn chuyển được sang trạng thái này. Tải lại rồi thử lại."),
            )
        })?;
    (state.log)(&format!("[jira] {key} → {}", moved.to_status));
    let board = state.board.clone();
    tauri::async_runtime::spawn(
        async move { board.refresh(&[SourceId::Jira, SourceId::Sprint]).await },
    );
    Ok(moved)
}
