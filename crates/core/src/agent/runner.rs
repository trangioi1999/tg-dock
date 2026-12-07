//! Review LinearB "AI sửa": fix one or more review threads of an MR with a coding agent.
//!
//! 1. preparing – read the MR and threads, find the local repo, make a worktree of the MR branch
//!    (outside the repo) and write the task file (comments fenced as untrusted data)
//! 2. coding – run Claude Code or kiro-cli headless in the worktree, streaming its output
//! 3. awaiting_approval – show the diff; nothing leaves the machine yet
//! 4. pushing – after a native confirmation: commit and push with a lease (or squash the branch
//!    into one commit), then optionally reply to and resolve each thread
//!
//! One run per MR; at most `agent.maxParallel` agents at once. Git steps on one repo take turns.
//! Cancel kills the agent and removes the worktree; pause keeps both.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use super::process::{build_args, command_of, run_agent};
use super::prompt::{
    build_review_fix_task, new_boundary, ReviewFixInput, AGENT_PROMPT, CONTINUE_NOTE, TASK_FILE,
};
use crate::config::{AgentKind, Config};
use crate::git::{
    commit_and_push, count_own_commits, create_worktree, project_slug, remove_worktree,
    squash_and_push, staged_diff, with_repo_lock,
};
use crate::models::{ReviewRun, RunLogLine, RunStatus};

pub const MAX_LOG_LINES: usize = 300;
pub const MAX_DIFF_CHARS: usize = 200_000;

/// The MR as the runner needs it.
#[derive(Debug, Clone)]
pub struct MrForFix {
    /// "group/project".
    pub project: String,
    pub url: String,
    pub input: ReviewFixInput,
}

/// What the runner needs from the app (GitLab, the OS dialog, the UI); a fake in tests.
pub trait ReviewFixHost: Send + Sync + 'static {
    fn config(&self) -> Config;
    fn load_mr(
        &self,
        project_id: u64,
        iid: u64,
        discussion_ids: Vec<String>,
    ) -> impl Future<Output = Result<MrForFix, String>> + Send;
    fn find_repo(&self, project: &str) -> Option<PathBuf>;
    fn worktree_root(&self) -> PathBuf;
    /// Full path of the agent command, `None` when not installed.
    fn resolve_agent(&self, command: &str) -> Option<PathBuf>;
    /// Native confirmation before pushing; `squash` = how many branch commits get squashed.
    fn confirm_push(
        &self,
        run: ReviewRun,
        squash: Option<usize>,
    ) -> impl Future<Output = bool> + Send;
    fn reply_and_resolve(
        &self,
        project_id: u64,
        iid: u64,
        discussion_id: String,
        body: String,
    ) -> impl Future<Output = Result<(), String>> + Send;
    /// Every change: send to the UI and keep on disk.
    fn changed(&self, runs: &[SavedRun]);
    fn log(&self, line: &str);
}

/// A run plus what is needed to continue it (also after a restart).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRun {
    pub run: ReviewRun,
    pub repo: Option<PathBuf>,
    pub local_branch: String,
    /// Remote head of the MR branch when the worktree was made.
    pub lease: Option<String>,
    pub input: Option<ReviewFixInput>,
    /// Extra guidance typed by the user for the last attempt.
    pub extra: Option<String>,
}

struct Ctx {
    saved: SavedRun,
    stop: Option<CancellationToken>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartFix {
    pub project_id: u64,
    pub mr_iid: u64,
    pub discussion_ids: Vec<String>,
    pub agent: AgentKind,
    #[serde(default)]
    pub model: Option<String>,
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn is_finished(s: RunStatus) -> bool {
    matches!(
        s,
        RunStatus::Done | RunStatus::Failed | RunStatus::Cancelled
    )
}

fn is_agent_running(s: RunStatus) -> bool {
    matches!(s, RunStatus::Preparing | RunStatus::Coding)
}

fn is_stopped(s: RunStatus) -> bool {
    matches!(s, RunStatus::Cancelled | RunStatus::Paused)
}

fn agent_label(kind: AgentKind) -> &'static str {
    match kind {
        AgentKind::Claude => "Claude Code",
        AgentKind::Kiro => "kiro-cli",
    }
}

fn truncate(text: String, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((i, _)) => format!("{}\n… (diff bị cắt bớt)", &text[..i]),
        None => text,
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| format!("Tác vụ nền lỗi: {e}"))
}

/// Commit message proposed for a run (the user can edit it before pushing).
pub fn default_message(run: &ReviewRun) -> String {
    let count = run.discussion_ids.len();
    let what = if count > 1 {
        format!("{count} review comments")
    } else {
        "review comment".into()
    };
    format!(
        "fix: address {what} on {}{}",
        run.mr_reference.clone().unwrap_or_default(),
        run.jira_key
            .as_deref()
            .map(|k| format!(" ({k})"))
            .unwrap_or_default()
    )
}

pub struct ReviewFixRunner<H: ReviewFixHost> {
    host: H,
    runs: Mutex<Vec<Ctx>>,
}

impl<H: ReviewFixHost> ReviewFixRunner<H> {
    pub fn new(host: H) -> Arc<Self> {
        Arc::new(ReviewFixRunner {
            host,
            runs: Mutex::new(Vec::new()),
        })
    }

    pub fn host(&self) -> &H {
        &self.host
    }

    /// Runs read back after a restart (see `store::restore_run`).
    pub fn restore(&self, saved: Vec<SavedRun>) {
        let mut runs = self.runs.lock().expect("runs");
        runs.extend(saved.into_iter().map(|saved| Ctx { saved, stop: None }));
        drop(runs);
        self.emit();
    }

    pub fn list(&self) -> Vec<ReviewRun> {
        self.runs
            .lock()
            .expect("runs")
            .iter()
            .map(|c| c.saved.run.clone())
            .collect()
    }

    pub fn snapshot(&self) -> Vec<SavedRun> {
        self.runs
            .lock()
            .expect("runs")
            .iter()
            .map(|c| c.saved.clone())
            .collect()
    }

    /// Worktree folders still used by a run.
    pub fn worktrees_in_use(&self) -> Vec<PathBuf> {
        self.list()
            .into_iter()
            .filter_map(|r| r.worktree_path.map(PathBuf::from))
            .collect()
    }

    fn emit(&self) {
        let snapshot = self.snapshot();
        self.host.changed(&snapshot);
    }

    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Ctx) -> T) -> Option<T> {
        let out = {
            let mut runs = self.runs.lock().expect("runs");
            runs.iter_mut().find(|c| c.saved.run.id == id).map(f)
        };
        if out.is_some() {
            self.emit();
        }
        out
    }

    fn get(&self, id: &str) -> Result<SavedRun, String> {
        self.runs
            .lock()
            .expect("runs")
            .iter()
            .find(|c| c.saved.run.id == id)
            .map(|c| c.saved.clone())
            .ok_or_else(|| "Không tìm thấy phiên AI sửa.".to_string())
    }

    fn status(&self, id: &str) -> Option<RunStatus> {
        self.runs
            .lock()
            .expect("runs")
            .iter()
            .find(|c| c.saved.run.id == id)
            .map(|c| c.saved.run.status)
    }

    fn log(&self, id: &str, message: impl Into<String>) {
        let message = message.into();
        self.with(id, |c| {
            let log = &mut c.saved.run.log;
            log.push(RunLogLine { at: now(), message });
            if log.len() > MAX_LOG_LINES {
                let extra = log.len() - MAX_LOG_LINES;
                log.drain(..extra);
            }
        });
    }

    fn set_status(&self, id: &str, status: RunStatus) {
        self.with(id, |c| c.saved.run.status = status);
    }

    fn ensure_slot(&self) -> Result<(), String> {
        let max = self.host.config().agent.max_parallel.max(1) as usize;
        let active = self
            .list()
            .iter()
            .filter(|r| is_agent_running(r.status))
            .count();
        if active >= max {
            return Err(format!(
                "Đang có {active}/{max} agent chạy. Chờ một phiên xong, hoặc tăng \"Số agent chạy song song\" trong Cài đặt."
            ));
        }
        Ok(())
    }

    fn fail(&self, id: &str, error: String) {
        if self.status(id).is_none_or(is_stopped) {
            return;
        }
        self.host.log(&format!("[agent {id}] {error}"));
        self.log(id, error.clone());
        self.with(id, |c| {
            c.saved.run.status = RunStatus::Failed;
            c.saved.run.error = Some(error);
            c.stop = None;
        });
    }

    pub fn start(self: &Arc<Self>, req: StartFix) -> Result<ReviewRun, String> {
        if req.discussion_ids.is_empty() {
            return Err("Chọn ít nhất một comment.".into());
        }
        if let Some(r) = self.list().into_iter().find(|r| {
            r.project_id == req.project_id && r.mr_iid == req.mr_iid && !is_finished(r.status)
        }) {
            return Err(format!(
                "MR {} đang có một phiên AI sửa. Duyệt hoặc hủy phiên đó trước.",
                r.mr_reference.unwrap_or_else(|| format!("!{}", req.mr_iid))
            ));
        }
        self.ensure_slot()?;
        // Keep only the latest finished run per thread.
        self.runs.lock().expect("runs").retain(|c| {
            !(is_finished(c.saved.run.status)
                && c.saved
                    .run
                    .discussion_ids
                    .iter()
                    .any(|d| req.discussion_ids.contains(d)))
        });
        let id = new_boundary()[..8].to_string();
        let run = ReviewRun {
            id: id.clone(),
            status: RunStatus::Preparing,
            agent: req.agent,
            model: req.model.clone(),
            project_id: req.project_id,
            mr_iid: req.mr_iid,
            discussion_ids: req.discussion_ids.clone(),
            mr_reference: None,
            mr_title: None,
            mr_url: None,
            source_branch: None,
            target_branch: None,
            jira_key: None,
            worktree_path: None,
            log: Vec::new(),
            diff: None,
            diff_stat: None,
            summary: None,
            commit_sha: None,
            resolved_ids: Vec::new(),
            error: None,
            created_at: now(),
        };
        self.runs.lock().expect("runs").push(Ctx {
            saved: SavedRun {
                run: run.clone(),
                repo: None,
                local_branch: format!("tg-dock/lb-{}-{id}", req.mr_iid),
                lease: None,
                input: None,
                extra: None,
            },
            stop: None,
        });
        self.emit();
        let this = self.clone();
        tokio::spawn(async move {
            if let Err(e) = this.prepare_and_run(&id, req).await {
                this.fail(&id, e);
            }
        });
        Ok(run)
    }

    async fn prepare_and_run(self: &Arc<Self>, id: &str, req: StartFix) -> Result<(), String> {
        self.log(id, "Đọc MR và comment…");
        let mr = self
            .host
            .load_mr(req.project_id, req.mr_iid, req.discussion_ids.clone())
            .await?;
        let input = mr.input.clone();
        self.with(id, |c| {
            let r = &mut c.saved.run;
            r.mr_reference = Some(input.mr_reference.clone());
            r.mr_title = Some(input.mr_title.clone());
            r.mr_url = Some(mr.url.clone());
            r.source_branch = Some(input.source_branch.clone());
            r.target_branch = Some(input.target_branch.clone());
            r.jira_key = input.jira_key.clone();
            c.saved.input = Some(input.clone());
        });
        let repo = self.host.find_repo(&mr.project).ok_or_else(|| {
            format!("Không thấy repo \"{}\" trên máy. Thêm nó trong Cài đặt > Repo trên máy rồi thử lại.", mr.project)
        })?;
        let dir = self
            .host
            .worktree_root()
            .join(project_slug(&mr.project))
            .join(format!("lb-{}-{id}", req.mr_iid));
        let local = self.get(id)?.local_branch;
        self.log(
            id,
            format!(
                "Tạo worktree {} từ origin/{}",
                dir.display(),
                input.source_branch
            ),
        );
        let lease = {
            let (repo, dir, source) = (repo.clone(), dir.clone(), input.source_branch.clone());
            blocking(move || {
                with_repo_lock(&repo, || create_worktree(&repo, &source, &dir, &local))
            })
            .await?
            .map_err(|e| e.message)?
        };
        self.with(id, |c| {
            c.saved.repo = Some(repo.clone());
            c.saved.lease = Some(lease);
            c.saved.run.worktree_path = Some(dir.display().to_string());
        });
        if self.status(id) == Some(RunStatus::Cancelled) {
            self.cleanup(id).await;
            return Ok(());
        }
        self.run_agent_step(id, None).await
    }

    async fn run_agent_step(self: &Arc<Self>, id: &str, note: Option<&str>) -> Result<(), String> {
        let saved = self.get(id)?;
        let dir = PathBuf::from(
            saved
                .run
                .worktree_path
                .clone()
                .ok_or("Worktree không còn; hãy bắt đầu lại.")?,
        );
        let input = saved
            .input
            .clone()
            .ok_or("Thiếu thông tin MR; hãy bắt đầu lại.")?;
        let extra = [saved.extra.as_deref(), note]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("\n\n");
        let task = build_review_fix_task(&input, Some(&extra), &new_boundary());
        tokio::fs::write(dir.join(TASK_FILE), task)
            .await
            .map_err(|e| format!("Không ghi được file nhiệm vụ: {e}"))?;

        let config = self.host.config().agent;
        let kind = saved.run.agent;
        let command = command_of(kind, &config).to_string();
        let program = self.host.resolve_agent(&command).ok_or_else(|| {
            format!("Không tìm thấy lệnh \"{command}\". Cài {} hoặc kiểm tra Cài đặt > LinearB & agent.", agent_label(kind))
        })?;
        let model = saved
            .run
            .model
            .clone()
            .or_else(|| (kind == AgentKind::Claude).then(|| config.claude.model.clone()));
        let args = build_args(kind, &config, model.as_deref(), AGENT_PROMPT);
        let claude_stream = args.iter().any(|a| a == "stream-json");
        let stop = CancellationToken::new();
        self.with(id, |c| {
            c.saved.run.status = RunStatus::Coding;
            c.saved.run.diff = None;
            c.saved.run.diff_stat = None;
            c.saved.run.error = None;
            c.saved.run.summary = None;
            c.stop = Some(stop.clone());
        });
        self.log(id, format!("Chạy {} ({})…", command, agent_label(kind)));
        let timeout = Duration::from_secs_f64((config.timeout_minutes.max(1.0)) * 60.0);
        let this = self.clone();
        let line_id = id.to_string();
        let outcome = run_agent(
            &program,
            &args,
            &dir,
            timeout,
            claude_stream,
            &stop,
            move |line| this.log(&line_id, line),
        )
        .await;
        // Stopped (pause/cancel) or replaced by a newer attempt: this step has nothing more to do.
        if stop.is_cancelled() || self.status(id).is_none_or(is_stopped) {
            return Ok(());
        }
        self.with(id, |c| c.stop = None);
        let outcome = outcome?;
        let _ = tokio::fs::remove_file(dir.join(TASK_FILE)).await;
        if outcome.timed_out {
            return Err(format!(
                "Agent chạy quá {} phút nên đã bị dừng.",
                config.timeout_minutes
            ));
        }
        let (diff, stat) = {
            let dir = dir.clone();
            blocking(move || staged_diff(&dir))
                .await?
                .map_err(|e| e.message)?
        };
        if diff.trim().is_empty() {
            return Err(match outcome.code {
                Some(0) => "Agent không thay đổi file nào.".into(),
                code => format!(
                    "Agent kết thúc với mã {} và không thay đổi file nào.",
                    code.map_or("?".into(), |c| c.to_string())
                ),
            });
        }
        let summary = (!outcome.output.is_empty()).then_some(outcome.output);
        self.with(id, |c| {
            c.saved.run.status = RunStatus::AwaitingApproval;
            c.saved.run.diff = Some(truncate(diff, MAX_DIFF_CHARS));
            c.saved.run.diff_stat = Some(stat);
            c.saved.run.summary = summary;
        });
        if outcome.code != Some(0) {
            self.log(
                id,
                format!(
                    "Agent kết thúc với mã {:?}; kiểm tra kỹ diff trước khi duyệt.",
                    outcome.code
                ),
            );
        }
        Ok(())
    }

    fn spawn_agent(self: &Arc<Self>, id: &str, note: Option<&'static str>) {
        let this = self.clone();
        let id = id.to_string();
        tokio::spawn(async move {
            if let Err(e) = this.run_agent_step(&id, note).await {
                this.fail(&id, e);
            }
        });
    }

    /// Commit and push the reviewed diff (after the native confirmation), then optionally reply to
    /// and resolve each thread. With `squash`, the branch's own commits and the fix become one
    /// commit. Returns false when the user said no. A refused push leaves the run waiting for
    /// approval with the error, the fix still staged.
    pub async fn approve(
        self: &Arc<Self>,
        id: &str,
        reply_and_resolve: bool,
        squash: bool,
        message: Option<String>,
    ) -> Result<bool, String> {
        let saved = self.get(id)?;
        if saved.run.status != RunStatus::AwaitingApproval {
            return Err("Phiên này không ở bước chờ duyệt.".into());
        }
        let dir = PathBuf::from(
            saved
                .run
                .worktree_path
                .clone()
                .ok_or("Worktree không còn.")?,
        );
        let repo = saved.repo.clone().ok_or("Không biết repo của phiên này.")?;
        let lease = saved
            .lease
            .clone()
            .ok_or("Không biết commit gốc của nhánh nên không push được.")?;
        let source = saved.run.source_branch.clone().unwrap_or_default();
        let target = saved.run.target_branch.clone().unwrap_or_default();
        let commits = if squash {
            let (dir, target) = (dir.clone(), target.clone());
            Some(
                blocking(move || count_own_commits(&dir, &target))
                    .await?
                    .map_err(|e| e.message)?,
            )
        } else {
            None
        };
        if !self.host.confirm_push(saved.run.clone(), commits).await {
            return Ok(false);
        }
        self.with(id, |c| {
            c.saved.run.status = RunStatus::Pushing;
            c.saved.run.error = None;
        });
        let message = message
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| default_message(&saved.run));
        let pushed = {
            let (repo, dir, source, lease, message) = (
                repo.clone(),
                dir.clone(),
                source.clone(),
                lease.clone(),
                message.clone(),
            );
            blocking(move || {
                with_repo_lock(&repo, || {
                    if squash {
                        squash_and_push(&dir, &source, &target, &lease, &message)
                            .map(|(sha, n)| (sha, Some(n)))
                    } else {
                        commit_and_push(&dir, &message, &source, &lease).map(|sha| (sha, None))
                    }
                })
            })
            .await?
        };
        let (sha, squashed) = match pushed {
            Ok(v) => v,
            Err(e) => {
                self.log(id, e.message.clone());
                self.with(id, |c| {
                    c.saved.run.status = RunStatus::AwaitingApproval;
                    c.saved.run.error = Some(e.message.clone());
                });
                return Err(e.message);
            }
        };
        self.with(id, |c| c.saved.run.commit_sha = Some(sha.clone()));
        self.log(
            id,
            match squashed {
                Some(n) => {
                    format!("Đã gộp {n} commit + bản sửa thành {sha} và force push lên {source}.")
                }
                None => format!("Đã push {sha} lên {source}."),
            },
        );
        if reply_and_resolve {
            let body = format!(
                "Đã sửa trong commit {sha} (tg-dock · {}).",
                agent_label(saved.run.agent)
            );
            for d in &saved.run.discussion_ids {
                if let Err(e) = self
                    .host
                    .reply_and_resolve(
                        saved.run.project_id,
                        saved.run.mr_iid,
                        d.clone(),
                        body.clone(),
                    )
                    .await
                {
                    self.log(id, format!("Không trả lời/resolve được thread {d}: {e}"));
                    continue;
                }
                self.with(id, |c| c.saved.run.resolved_ids.push(d.clone()));
            }
            let n = self.get(id)?.run.resolved_ids.len();
            self.log(id, format!("Đã trả lời và resolve {n} comment."));
        }
        self.set_status(id, RunStatus::Done);
        self.cleanup(id).await;
        Ok(true)
    }

    /// Run the agent again in the same worktree, with extra guidance from the user.
    pub fn redo(self: &Arc<Self>, id: &str, extra: String) -> Result<(), String> {
        let saved = self.get(id)?;
        if !matches!(
            saved.run.status,
            RunStatus::AwaitingApproval | RunStatus::Failed
        ) {
            return Err("Chỉ chạy lại được khi đang chờ duyệt hoặc đã lỗi.".into());
        }
        if saved.run.worktree_path.is_none() {
            return Err("Worktree không còn; hãy bắt đầu lại.".into());
        }
        self.ensure_slot()?;
        self.with(id, |c| {
            c.saved.extra = Some(extra.trim().to_string()).filter(|e| !e.is_empty())
        });
        self.log(id, "Chạy lại với hướng dẫn thêm…");
        self.spawn_agent(id, None);
        Ok(())
    }

    /// Stop the agent but keep the worktree and its changes.
    pub fn pause(&self, id: &str) -> Result<(), String> {
        let stop = self
            .with(id, |c| {
                if c.saved.run.status != RunStatus::Coding {
                    return Err("Chỉ tạm dừng được khi agent đang chạy.".to_string());
                }
                c.saved.run.status = RunStatus::Paused;
                Ok(c.stop.take())
            })
            .ok_or("Không tìm thấy phiên AI sửa.")??;
        if let Some(s) = stop {
            s.cancel();
        }
        self.log(
            id,
            "Đã tạm dừng. Thay đổi đang làm dở vẫn giữ trong worktree.",
        );
        Ok(())
    }

    pub fn resume(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let saved = self.get(id)?;
        if saved.run.status != RunStatus::Paused {
            return Err("Phiên này không ở trạng thái tạm dừng.".into());
        }
        if saved
            .run
            .worktree_path
            .as_deref()
            .is_none_or(|p| !Path::new(p).exists())
            || saved.input.is_none()
        {
            return Err("Worktree không còn; hãy bắt đầu lại.".into());
        }
        self.ensure_slot()?;
        self.log(id, "Tiếp tục…");
        self.spawn_agent(id, Some(CONTINUE_NOTE));
        Ok(())
    }

    pub async fn cancel(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let stop = self.with(id, |c| {
            c.saved.run.status = RunStatus::Cancelled;
            c.stop.take()
        });
        let Some(stop) = stop else {
            return Err("Không tìm thấy phiên AI sửa.".into());
        };
        if let Some(s) = stop {
            s.cancel();
        }
        self.cleanup(id).await;
        self.log(id, "Đã hủy và xóa worktree.");
        Ok(())
    }

    /// Forget a finished run, removing a worktree kept after a failure.
    pub async fn dismiss(self: &Arc<Self>, id: &str) {
        if self.status(id).is_some_and(is_finished) {
            self.cleanup(id).await;
            self.runs
                .lock()
                .expect("runs")
                .retain(|c| c.saved.run.id != id);
            self.emit();
        }
    }

    /// Quitting: stop agents; working runs come back paused next time (see `store::restore_run`).
    pub fn shutdown(&self) {
        for c in self.runs.lock().expect("runs").iter_mut() {
            if let Some(s) = c.stop.take() {
                s.cancel();
            }
        }
    }

    async fn cleanup(&self, id: &str) {
        let Ok(saved) = self.get(id) else { return };
        if let (Some(repo), Some(dir)) = (saved.repo.clone(), saved.run.worktree_path.clone()) {
            let local = saved.local_branch.clone();
            let _ = blocking(move || {
                with_repo_lock(&repo, || remove_worktree(&repo, Path::new(&dir), &local))
            })
            .await;
            self.with(id, |c| c.saved.run.worktree_path = None);
        }
    }
}
