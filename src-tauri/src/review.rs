//! The real host of the review-fix runner: GitLab, local repos, the agent CLIs, the OS dialog and
//! the UI event `runs://update`. Runs are kept in `review-runs.json` in the app data folder.

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tg_dock_core::agent::janitor::clean_orphans;
use tg_dock_core::agent::prompt::{find_jira_key, ReviewComment, ReviewFixInput};
use tg_dock_core::agent::resolve::{is_executable, resolve_command};
use tg_dock_core::agent::runner::{MrForFix, ReviewFixHost, ReviewFixRunner, SavedRun};
use tg_dock_core::agent::store::{load, restore_run, RunStore};
use tg_dock_core::config::Config;
use tg_dock_core::gitlab::mr::mr_ui_error;
use tg_dock_core::models::ReviewRun;
use tg_dock_core::repos::{expand_home, find_repo, home_dir};
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

pub const RUNS_EVENT: &str = "runs://update";

pub type Runner = Arc<ReviewFixRunner<AppHost>>;

pub struct AppHost {
    app: AppHandle,
    store: RunStore,
}

impl AppHost {
    fn state(&self) -> tauri::State<'_, AppState> {
        self.app.state::<AppState>()
    }
}

fn str_at<'a>(v: &'a Value, path: &str) -> Option<&'a str> {
    v.pointer(path).and_then(Value::as_str)
}

impl ReviewFixHost for AppHost {
    fn config(&self) -> Config {
        self.state().config()
    }

    async fn load_mr(
        &self,
        project_id: u64,
        iid: u64,
        discussion_ids: Vec<String>,
    ) -> Result<MrForFix, String> {
        let client = self
            .state()
            .board
            .gitlab_for_actions()
            .map_err(|e| e.message)?;
        let cancel = CancellationToken::new();
        let mr = client
            .merge_request(project_id, iid, &cancel)
            .await
            .map_err(|e| mr_ui_error(&e, &client).message)?;
        let mut comments = Vec::new();
        for id in &discussion_ids {
            let d = client
                .discussion(project_id, iid, id, &cancel)
                .await
                .map_err(|e| mr_ui_error(&e, &client).message)?;
            let note = d.pointer("/notes/0").ok_or("Không tìm thấy comment.")?;
            comments.push(ReviewComment {
                author: str_at(note, "/author/username").unwrap_or("?").to_string(),
                body: str_at(note, "/body").unwrap_or_default().to_string(),
                path: str_at(note, "/position/new_path")
                    .or_else(|| str_at(note, "/position/old_path"))
                    .map(str::to_string),
                line: note
                    .pointer("/position/new_line")
                    .and_then(Value::as_u64)
                    .or_else(|| note.pointer("/position/old_line").and_then(Value::as_u64))
                    .map(|l| l as u32),
            });
        }
        let reference = str_at(&mr, "/references/full")
            .map(str::to_string)
            .unwrap_or_else(|| format!("!{iid}"));
        let title = str_at(&mr, "/title").unwrap_or_default().to_string();
        let source = str_at(&mr, "/source_branch")
            .unwrap_or_default()
            .to_string();
        if mr.get("source_project_id") != mr.get("target_project_id") {
            return Err("MR từ fork: tg-dock không push được lên nhánh của fork.".into());
        }
        Ok(MrForFix {
            project: reference.split('!').next().unwrap_or_default().to_string(),
            url: str_at(&mr, "/web_url").unwrap_or_default().to_string(),
            input: ReviewFixInput {
                mr_reference: reference,
                jira_key: find_jira_key(&[&title, &source]),
                mr_title: title,
                source_branch: source,
                target_branch: str_at(&mr, "/target_branch")
                    .unwrap_or_default()
                    .to_string(),
                comments,
            },
        })
    }

    fn find_repo(&self, project: &str) -> Option<PathBuf> {
        find_repo(&self.config().repos, project)
    }

    fn worktree_root(&self) -> PathBuf {
        expand_home(&self.config().review.worktree_root)
    }

    fn resolve_agent(&self, command: &str) -> Option<PathBuf> {
        let path = std::env::var("PATH").ok();
        resolve_command(
            command,
            path.as_deref(),
            home_dir().as_deref(),
            &is_executable,
        )
    }

    async fn confirm_push(&self, run: ReviewRun, squash: Option<usize>) -> bool {
        let branch = run.source_branch.clone().unwrap_or_default();
        let what = match squash {
            Some(n) => format!(
                "Gộp {n} commit của nhánh và bản sửa thành 1 commit rồi force push (with lease) lên {branch}?"
            ),
            None => format!("Commit bản sửa và push lên {branch}?"),
        };
        let text = format!(
            "{what}\n\nMR: {}\n{}",
            run.mr_reference.unwrap_or_default(),
            run.diff_stat.unwrap_or_default()
        );
        let app = self.app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            app.dialog()
                .message(text)
                .title("Push bản sửa của agent")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Push".into(),
                    "Hủy".into(),
                ))
                .blocking_show()
        })
        .await
        .unwrap_or(false)
    }

    async fn reply_and_resolve(
        &self,
        project_id: u64,
        iid: u64,
        discussion_id: String,
        body: String,
    ) -> Result<(), String> {
        let client = self
            .state()
            .board
            .gitlab_for_actions()
            .map_err(|e| e.message)?;
        client
            .reply(project_id, iid, &discussion_id, &body)
            .await
            .map_err(|e| mr_ui_error(&e, &client).message)?;
        client
            .resolve(project_id, iid, &discussion_id)
            .await
            .map_err(|e| mr_ui_error(&e, &client).message)?;
        Ok(())
    }

    fn changed(&self, runs: &[SavedRun]) {
        let list: Vec<&ReviewRun> = runs.iter().map(|r| &r.run).collect();
        let _ = self.app.emit(RUNS_EVENT, &list);
        self.store.save(runs);
    }

    fn log(&self, line: &str) {
        (self.state().log)(line);
    }
}

/// Create the runner, bring back saved runs and clean orphan worktrees in the background.
pub fn setup(app: &AppHandle, data_dir: PathBuf) -> Runner {
    let file = data_dir.join("review-runs.json");
    let store = RunStore::new(file.clone());
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let saved: Vec<SavedRun> = load(&file)
        .into_iter()
        .filter_map(|s| restore_run(s, &now))
        .collect();
    let runner = ReviewFixRunner::new(AppHost {
        app: app.clone(),
        store,
    });
    runner.restore(saved);
    let in_use = runner.worktrees_in_use();
    let root = runner.host().worktree_root();
    let log = app.state::<AppState>().log.clone();
    std::thread::spawn(move || {
        let result = clean_orphans(&root, &in_use);
        if result.removed > 0 || !result.kept_with_changes.is_empty() {
            log(&format!(
                "[janitor] removed {} orphan worktrees, kept {} with changes",
                result.removed,
                result.kept_with_changes.len()
            ));
        }
    });
    runner
}

/// Quitting: stop agents (their runs come back paused) and write the run file now.
pub fn shutdown(runner: &Runner) {
    runner.shutdown();
    runner.host().store.save(&runner.snapshot());
    runner.host().store.flush();
}
