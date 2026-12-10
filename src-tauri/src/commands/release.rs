//! Releases: Jira versions of a project and the issues of one version (read on demand, not a
//! board source: the screen loads them when it opens).

use chrono::Local;
use tauri::State;
use tg_dock_core::http::{encode_component, to_ui_error};
use tg_dock_core::jira::release::{
    candidate_projects, load_release_issues, load_versions, map_user, ReleaseIssues, ReleaseList,
};
use tg_dock_core::models::{UiError, UiErrorKind};
use tokio_util::sync::CancellationToken;

use super::ui_error;
use crate::state::AppState;

/// Versions of `project`, or of the board's project (else the project of most of my tasks).
#[tauri::command]
pub async fn jira_releases(
    state: State<'_, AppState>,
    project: Option<String>,
) -> Result<ReleaseList, UiError> {
    let client = state.board.jira_for_actions()?;
    let config = state.config();
    let cancel = CancellationToken::new();
    let board_key = match config.sprint.board_id {
        Some(id) => client.board(id, &cancel).await.ok().and_then(|b| {
            b.get("location")
                .and_then(|l| l.get("projectKey"))
                .and_then(|k| k.as_str())
                .map(str::to_string)
        }),
        None => None,
    };
    let task_keys: Vec<String> = state
        .board
        .state()
        .jira
        .data
        .map(|d| d.mine)
        .unwrap_or_default();
    let projects = candidate_projects(project.as_deref(), board_key.as_deref(), &task_keys);
    let Some(chosen) = projects.first().cloned() else {
        return Err(ui_error(
            UiErrorKind::Config,
            "Chưa biết project Jira nào: chọn board ở Settings › Sprint, hoặc để Tasks tải task của bạn trước.",
        ));
    };
    let versions = load_versions(&client, &chosen, Local::now().date_naive(), &cancel)
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))?;
    let me = client
        .myself(&cancel)
        .await
        .ok()
        .and_then(|m| map_user(Some(&m)));
    Ok(ReleaseList {
        url: format!(
            "{}/projects/{}?selectedItem=com.atlassian.jira.jira-projects-plugin%3Arelease-page",
            client.base_url(),
            encode_component(&chosen)
        ),
        project: chosen,
        projects,
        versions,
        me,
    })
}

/// Issues whose Fix version is `version_id`.
#[tauri::command]
pub async fn jira_release_issues(
    state: State<'_, AppState>,
    project: String,
    version_id: String,
) -> Result<ReleaseIssues, UiError> {
    if version_id.is_empty() || !version_id.chars().all(|c| c.is_ascii_digit()) {
        return Err(ui_error(UiErrorKind::Config, "Version id không hợp lệ."));
    }
    let client = state.board.jira_for_actions()?;
    load_release_issues(&client, &project, &version_id, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "Jira", state.board.timeout()))
}
