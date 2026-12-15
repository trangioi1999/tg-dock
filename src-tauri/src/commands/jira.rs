//! Jira writes TG Dock makes on a click: status changes and worklogs.

use tauri::State;
use tg_dock_core::http::to_ui_error;
use tg_dock_core::jira::status::{
    check_dates, issue_dates, list_transitions, transition_issue, DateInput, IssueDates,
    JiraTransition,
};
use tg_dock_core::jira::worklog::{check_worklog, log_work, WorklogInput};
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

/// The issue's start and end date fields and what they hold, for the dialog that starts work.
#[tauri::command]
pub async fn jira_issue_dates(
    state: State<'_, AppState>,
    key: String,
) -> Result<IssueDates, UiError> {
    let client = state.board.jira_for_actions()?;
    issue_dates(&client, &key, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))
}

/// Move `key` to another status (setting `dates` first), then reload tasks and the sprint so the new status shows.
#[tauri::command]
pub async fn jira_transition(
    state: State<'_, AppState>,
    key: String,
    transition_id: String,
    worklog: Option<WorklogInput>,
    dates: Option<Vec<DateInput>>,
) -> Result<JiraTransition, UiError> {
    let client = state.board.jira_for_actions()?;
    let dates = dates.unwrap_or_default();
    if let Some(msg) = check_dates(&dates) {
        return Err(ui_error(UiErrorKind::Config, msg));
    }
    if let Some(msg) = worklog
        .as_ref()
        .and_then(|w| check_worklog(&w.started, w.seconds))
    {
        return Err(ui_error(UiErrorKind::Config, msg));
    }
    let moved = transition_issue(
        &client,
        &key,
        &transition_id,
        worklog.as_ref(),
        &dates,
        &CancellationToken::new(),
    )
    .await
    .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))?
    .ok_or_else(|| {
        ui_error(
            UiErrorKind::Conflict,
            format!("{key} không còn chuyển được sang trạng thái này. Tải lại rồi thử lại."),
        )
    })?;
    (state.log)(&format!(
        "[jira] {key} → {}{}{}",
        moved.to_status,
        dates
            .iter()
            .map(|d| format!(", {}={}", d.field, d.value.as_deref().unwrap_or("∅")))
            .collect::<String>(),
        worklog
            .map(|w| format!(", logged {}s", w.seconds))
            .unwrap_or_default()
    ));
    let board = state.board.clone();
    tauri::async_runtime::spawn(
        async move { board.refresh(&[SourceId::Jira, SourceId::Sprint]).await },
    );
    Ok(moved)
}

/// Log time on `key`, then reload tasks and the sprint so the hours show.
#[tauri::command]
pub async fn jira_log_work(
    state: State<'_, AppState>,
    key: String,
    started: String,
    seconds: u32,
    comment: Option<String>,
) -> Result<(), UiError> {
    let client = state.board.jira_for_actions()?;
    log_work(
        &client,
        &key,
        &started,
        seconds,
        comment.as_deref(),
        &CancellationToken::new(),
    )
    .await
    .map_err(|e| match e {
        Ok(message) => ui_error(UiErrorKind::Config, message),
        Err(e) => to_ui_error(&e, "Jira", state.board.timeout()),
    })?;
    (state.log)(&format!("[jira] logged {seconds}s on {key}"));
    let board = state.board.clone();
    tauri::async_runtime::spawn(
        async move { board.refresh(&[SourceId::Jira, SourceId::Sprint]).await },
    );
    Ok(())
}
