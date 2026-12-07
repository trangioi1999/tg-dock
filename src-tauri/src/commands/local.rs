//! Things on this computer: local repos, agent CLIs and worktrees (all blocking work runs off the
//! async runtime).

use std::path::PathBuf;

use serde_json::json;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tg_dock_core::agent::resolve::{detect, AgentDetect};
use tg_dock_core::config::RepoLink;
use tg_dock_core::models::{UiError, UiErrorKind};
use tg_dock_core::repos::{expand_home, scan, status, KnownProjects, RepoCandidate, RepoStatus};
use tg_dock_core::worktrees::{clean, usage, CleanResult, WorktreeUsage};

use super::ui_error;
use crate::state::{AppState, PatchResult};

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, UiError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| ui_error(UiErrorKind::Http, format!("Tác vụ nền lỗi: {e}")))
}

/// The OS folder picker; `None` when cancelled.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>, UiError> {
    blocking(move || {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| p.display().to_string())
    })
    .await
}

#[tauri::command]
pub async fn repos_scan(
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<RepoCandidate>, UiError> {
    let path = expand_home(&dir);
    if !path.is_dir() {
        return Err(ui_error(
            UiErrorKind::Config,
            format!("Không thấy thư mục {dir}"),
        ));
    }
    let config = state.config();
    let known = KnownProjects {
        gitlab_host: url::Url::parse(&config.gitlab.base_url)
            .ok()
            .and_then(|u| u.host_str().map(str::to_string)),
        projects: config.gitlab.project_ids.clone(),
        groups: config.gitlab.group_ids.clone(),
    };
    blocking(move || scan(&path, &known)).await
}

#[tauri::command]
pub async fn repos_status(state: State<'_, AppState>) -> Result<Vec<RepoStatus>, UiError> {
    let repos = state.config().repos;
    blocking(move || repos.iter().map(status).collect()).await
}

#[tauri::command]
pub fn repos_set(state: State<'_, AppState>, list: Vec<RepoLink>) -> PatchResult {
    state.patch_settings(&json!({ "repos": list })).0
}

#[tauri::command]
pub async fn agent_detect(state: State<'_, AppState>) -> Result<AgentDetect, UiError> {
    let agent = state.config().agent;
    blocking(move || detect(&agent)).await
}

#[tauri::command]
pub async fn worktrees_usage(state: State<'_, AppState>) -> Result<WorktreeUsage, UiError> {
    let root = state.config().review.worktree_root;
    blocking(move || usage(&root)).await
}

/// Removes every worktree no run holds. (Review runs keep theirs once they exist: see `held_worktrees`.)
#[tauri::command]
pub async fn worktrees_clean(state: State<'_, AppState>) -> Result<CleanResult, UiError> {
    let config = state.config();
    let keep = held_worktrees(&state);
    let result =
        blocking(move || clean(&config.review.worktree_root, &keep, &config.repos)).await?;
    (state.log)(&format!(
        "[worktrees] removed {} kept {} errors {}",
        result.removed,
        result.kept,
        result.errors.len()
    ));
    Ok(result)
}

/// Worktrees that unfinished runs still use.
fn held_worktrees(_state: &AppState) -> Vec<PathBuf> {
    Vec::new()
}
