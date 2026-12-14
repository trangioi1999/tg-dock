//! Merge Request actions. Writes go straight to GitLab (approve carries the sha the user saw, so a
//! new commit is refused with 409), then the MR lists reload in the background.

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tg_dock_core::board::SourceData;
use tg_dock_core::config::GitHost;
use tg_dock_core::git::{ensure_branch_worktree, project_slug};
use tg_dock_core::github::pr as gh;
use tg_dock_core::github::GitHubClient;
use tg_dock_core::gitlab::mr::{
    approve, load_mr_detail, merge_ui_error, mr_ui_error, search_merge_requests,
};
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::ide::{ide_label, open_with_cli};
use tg_dock_core::models::{MrDetail, MrQuery, MrSearchResult, SourceId, UiError, UiErrorKind};
use tg_dock_core::repos::{expand_home, find_repo};
use tokio_util::sync::CancellationToken;

use super::ui_error;
use crate::state::AppState;

fn reload_mr(state: &AppState) {
    let board = state.board.clone();
    tauri::async_runtime::spawn(
        async move { board.refresh(&[SourceId::Mr, SourceId::Linearb]).await },
    );
}

/// My GitLab username: from the loaded MR lists, else asked from GitLab.
async fn me(state: &AppState, client: &GitLabClient) -> Result<String, UiError> {
    if let Some(SourceData::Mr(lists)) = state.board.source_state(SourceId::Mr).data {
        if !lists.me.is_empty() {
            return Ok(lists.me);
        }
    }
    let user = client
        .current_user(&CancellationToken::new())
        .await
        .map_err(|e| mr_ui_error(&e, client))?;
    Ok(user["username"].as_str().unwrap_or_default().to_string())
}

fn on_github(state: &AppState) -> bool {
    state.config().git_host == GitHost::Github
}

/// My GitHub login: from the loaded lists, else asked from GitHub.
async fn me_github(state: &AppState, client: &GitHubClient) -> Result<String, UiError> {
    if let Some(SourceData::Mr(lists)) = state.board.source_state(SourceId::Mr).data {
        if !lists.me.is_empty() {
            return Ok(lists.me);
        }
    }
    let user = client
        .current_user(&CancellationToken::new())
        .await
        .map_err(|e| gh::pr_ui_error(&e, client))?;
    Ok(user["login"].as_str().unwrap_or_default().to_string())
}

fn not_on_github(what: &str) -> UiError {
    ui_error(
        UiErrorKind::Config,
        format!("GitHub không hỗ trợ {what} từ TG Dock. Hãy làm trên GitHub."),
    )
}

#[tauri::command]
pub async fn mr_detail(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
) -> Result<MrDetail, UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        let me = me_github(&state, &client).await?;
        return gh::load_pull_detail(&client, project_id, iid, &me, &CancellationToken::new())
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client));
    }
    let client = state.board.gitlab_for_actions()?;
    let me = me(&state, &client).await?;
    load_mr_detail(&client, project_id, iid, &me, &CancellationToken::new())
        .await
        .map_err(|e| mr_ui_error(&e, &client))
}

/// One page of the "All MRs" tab: merged MRs, other people's MRs, a search.
#[tauri::command]
pub async fn mr_search(
    state: State<'_, AppState>,
    query: MrQuery,
) -> Result<MrSearchResult, UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        let me = me_github(&state, &client).await?;
        let repos = state.config().github.repos;
        return gh::search_pull_requests(&client, &me, &query, &repos, &CancellationToken::new())
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client));
    }
    let client = state.board.gitlab_for_actions()?;
    let me = me(&state, &client).await?;
    let config = state.config();
    search_merge_requests(
        &client,
        &me,
        &query,
        &config.gitlab.group_ids,
        &config.gitlab.project_ids,
        &CancellationToken::new(),
    )
    .await
    .map_err(|e| mr_ui_error(&e, &client))
}

#[tauri::command]
pub async fn mr_approve(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
    sha: String,
    comment: Option<String>,
) -> Result<(), UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        gh::approve(&client, project_id, iid, &sha, comment.as_deref())
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client))?;
        (state.log)(&format!("[pr] approved {project_id}#{iid}"));
        reload_mr(&state);
        return Ok(());
    }
    let client = state.board.gitlab_for_actions()?;
    approve(&client, project_id, iid, &sha, comment.as_deref())
        .await
        .map_err(|e| mr_ui_error(&e, &client))?;
    (state.log)(&format!("[mr] approved {project_id}!{iid}"));
    reload_mr(&state);
    Ok(())
}

#[tauri::command]
pub async fn mr_unapprove(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
) -> Result<(), UiError> {
    if on_github(&state) {
        return Err(not_on_github("rút lại approve"));
    }
    let client = state.board.gitlab_for_actions()?;
    client
        .unapprove(project_id, iid)
        .await
        .map_err(|e| mr_ui_error(&e, &client))?;
    reload_mr(&state);
    Ok(())
}

#[tauri::command]
pub async fn mr_merge(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
    sha: String,
    squash: bool,
    remove_source_branch: bool,
) -> Result<(), UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        gh::merge(&client, project_id, iid, &sha, squash)
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client))?;
        (state.log)(&format!("[pr] merged {project_id}#{iid}"));
        reload_mr(&state);
        return Ok(());
    }
    let client = state.board.gitlab_for_actions()?;
    client
        .merge(project_id, iid, &sha, squash, remove_source_branch)
        .await
        .map_err(|e| merge_ui_error(&e, &client))?;
    (state.log)(&format!("[mr] merged {project_id}!{iid}"));
    reload_mr(&state);
    Ok(())
}

fn non_empty(body: &str) -> Result<&str, UiError> {
    let body = body.trim();
    if body.is_empty() {
        Err(ui_error(
            UiErrorKind::Config,
            "Nội dung comment đang trống.",
        ))
    } else {
        Ok(body)
    }
}

#[tauri::command]
pub async fn mr_reply(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
    discussion_id: String,
    body: String,
) -> Result<(), UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        return gh::reply(&client, project_id, iid, &discussion_id, non_empty(&body)?)
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client));
    }
    let client = state.board.gitlab_for_actions()?;
    client
        .reply(project_id, iid, &discussion_id, non_empty(&body)?)
        .await
        .map_err(|e| mr_ui_error(&e, &client))?;
    Ok(())
}

#[tauri::command]
pub async fn mr_comment(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
    body: String,
) -> Result<(), UiError> {
    if on_github(&state) {
        let client = state.board.github_for_actions()?;
        return gh::comment(&client, project_id, iid, non_empty(&body)?)
            .await
            .map_err(|e| gh::pr_ui_error(&e, &client));
    }
    let client = state.board.gitlab_for_actions()?;
    client
        .comment(project_id, iid, non_empty(&body)?)
        .await
        .map_err(|e| mr_ui_error(&e, &client))?;
    Ok(())
}

#[tauri::command]
pub async fn mr_resolve(
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
    discussion_id: String,
) -> Result<(), UiError> {
    if on_github(&state) {
        return Err(not_on_github("đánh dấu resolve"));
    }
    let client = state.board.gitlab_for_actions()?;
    client
        .resolve(project_id, iid, &discussion_id)
        .await
        .map_err(|e| mr_ui_error(&e, &client))?;
    (state.log)(&format!("[mr] resolved a thread on {project_id}!{iid}"));
    reload_mr(&state);
    Ok(())
}

/// Worktree `<worktreeRoot>/<project-slug>/mr-<iid>` on the MR's source branch, opened in the IDE.
/// Returns the folder.
#[tauri::command]
pub async fn mr_open_in_ide(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: u64,
    iid: u64,
) -> Result<String, UiError> {
    let (project, source) = if on_github(&state) {
        let client = state.board.github_for_actions()?;
        let cancel = CancellationToken::new();
        let fail = |e: tg_dock_core::http::RequestError| gh::pr_ui_error(&e, &client);
        let repo = client.repo_name(project_id, &cancel).await.map_err(fail)?;
        let raw = client.pull(&repo, iid, &cancel).await.map_err(fail)?;
        if raw["head"]["repo"]["id"]
            .as_u64()
            .is_some_and(|p| p != project_id)
        {
            return Err(ui_error(
                UiErrorKind::Config,
                "Pull request từ fork: hãy mở trên GitHub.",
            ));
        }
        let source = raw["head"]["ref"].as_str().unwrap_or_default().to_string();
        if repo.is_empty() || source.is_empty() {
            return Err(ui_error(
                UiErrorKind::Http,
                "GitHub không trả về repo hay nhánh của pull request.",
            ));
        }
        (repo, source)
    } else {
        let client = state.board.gitlab_for_actions()?;
        let raw = client
            .merge_request(project_id, iid, &CancellationToken::new())
            .await
            .map_err(|e| mr_ui_error(&e, &client))?;
        let reference = raw["references"]["full"].as_str().unwrap_or_default();
        let project = reference.split('!').next().unwrap_or_default().to_string();
        let source = raw["source_branch"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        if project.is_empty() || source.is_empty() {
            return Err(ui_error(
                UiErrorKind::Http,
                "GitLab không trả về project hay nhánh của MR.",
            ));
        }
        if raw["source_project_id"]
            .as_u64()
            .is_some_and(|p| p != project_id)
        {
            return Err(ui_error(
                UiErrorKind::Config,
                "MR từ fork: hãy mở trên GitLab.",
            ));
        }
        (project, source)
    };
    let config = state.config();
    let Some(repo) = find_repo(&config.repos, &project) else {
        return Err(ui_error(
            UiErrorKind::Config,
            format!("Chưa có repo {project} trên máy. Thêm trong Cài đặt → Repo trên máy."),
        ));
    };
    let dir = expand_home(&config.review.worktree_root)
        .join(project_slug(&project))
        .join(format!("mr-{iid}"));
    let local = format!("tg-dock/mr-{iid}");
    let dir2 = dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ensure_branch_worktree(&repo, &dir2, &source, &local)
    })
    .await
    .map_err(|e| ui_error(UiErrorKind::Http, format!("Tác vụ nền lỗi: {e}")))?
    .map_err(|e| ui_error(UiErrorKind::Http, e.message))?;
    let ide = config.review.ide.clone();
    if ide == "default" {
        app.opener()
            .open_path(dir.display().to_string(), None::<&str>)
            .map_err(|e| ui_error(UiErrorKind::Http, format!("Không mở được thư mục: {e}")))?;
    } else {
        open_with_cli(&ide, &dir).map_err(|m| ui_error(UiErrorKind::Config, m))?;
    }
    (state.log)(&format!(
        "[mr] opened {project}!{iid} in {}",
        ide_label(&ide)
    ));
    Ok(dir.display().to_string())
}
