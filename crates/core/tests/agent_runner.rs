#![cfg(unix)]
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tg_dock_core::agent::prompt::{ReviewComment, ReviewFixInput};
use tg_dock_core::agent::runner::{MrForFix, ReviewFixHost, ReviewFixRunner, SavedRun, StartFix};
use tg_dock_core::config::{AgentKind, Config};
use tg_dock_core::git::git;
use tg_dock_core::models::{ReviewRun, RunStatus};

struct Fake {
    repo: PathBuf,
    root: PathBuf,
    agent: PathBuf,
    confirm: bool,
    max_parallel: u32,
    replies: Arc<Mutex<Vec<String>>>,
}

impl ReviewFixHost for Fake {
    fn config(&self) -> Config {
        let mut c = Config::default();
        c.agent.max_parallel = self.max_parallel;
        c.agent.claude.args = vec!["-p".into()];
        c
    }
    async fn load_mr(&self, _p: u64, iid: u64, ids: Vec<String>) -> Result<MrForFix, String> {
        Ok(MrForFix {
            project: "bb/app".into(),
            url: "https://gitlab.test/bb/app/-/merge_requests/1".into(),
            input: ReviewFixInput {
                mr_reference: format!("bb/app!{iid}"),
                mr_title: "PAY-1 thing".into(),
                source_branch: "feature/x".into(),
                target_branch: "main".into(),
                jira_key: Some("PAY-1".into()),
                comments: ids
                    .iter()
                    .map(|_| ReviewComment {
                        author: "linearb-bot".into(),
                        body: "fix b".into(),
                        path: Some("b.txt".into()),
                        line: Some(1),
                    })
                    .collect(),
            },
        })
    }
    fn find_repo(&self, _p: &str) -> Option<PathBuf> {
        Some(self.repo.clone())
    }
    fn worktree_root(&self) -> PathBuf {
        self.root.clone()
    }
    fn resolve_agent(&self, _c: &str) -> Option<PathBuf> {
        Some(self.agent.clone())
    }
    async fn confirm_push(&self, _r: ReviewRun, _s: Option<usize>) -> bool {
        self.confirm
    }
    async fn reply_and_resolve(
        &self,
        _p: u64,
        _i: u64,
        d: String,
        body: String,
    ) -> Result<(), String> {
        self.replies.lock().unwrap().push(format!("{d}: {body}"));
        Ok(())
    }
    fn changed(&self, _runs: &[SavedRun]) {}
    fn log(&self, _l: &str) {}
}

type Setup = (
    tempfile::TempDir,
    Arc<ReviewFixRunner<Fake>>,
    PathBuf,
    Arc<Mutex<Vec<String>>>,
);

fn script(dir: &Path, body: &str) -> PathBuf {
    let p = dir.join("agent.sh");
    fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
    p
}

fn setup(agent_body: &str, max_parallel: u32) -> Setup {
    let tmp = tempfile::tempdir().unwrap();
    let remote = tmp.path().join("remote.git");
    fs::create_dir_all(&remote).unwrap();
    git(&["init", "-q", "--bare", "-b", "main"], &remote).unwrap();
    let mine = tmp.path().join("mine");
    git(
        &[
            "clone",
            "-q",
            remote.to_str().unwrap(),
            mine.to_str().unwrap(),
        ],
        tmp.path(),
    )
    .unwrap();
    git(&["config", "user.email", "a@b"], &mine).unwrap();
    git(&["config", "user.name", "a"], &mine).unwrap();
    fs::write(mine.join("b.txt"), "old\n").unwrap();
    git(&["add", "."], &mine).unwrap();
    git(&["commit", "-q", "-m", "base"], &mine).unwrap();
    git(
        &[
            "push",
            "-q",
            "origin",
            "HEAD:refs/heads/main",
            "HEAD:refs/heads/feature/x",
        ],
        &mine,
    )
    .unwrap();
    let agent = script(tmp.path(), agent_body);
    let replies = Arc::new(Mutex::new(Vec::new()));
    let runner = ReviewFixRunner::new(Fake {
        repo: mine.clone(),
        root: tmp.path().join("wt"),
        agent,
        confirm: true,
        max_parallel,
        replies: replies.clone(),
    });
    (tmp, runner, mine, replies)
}

async fn wait_for(runner: &ReviewFixRunner<Fake>, id: &str, want: RunStatus) -> ReviewRun {
    for _ in 0..200 {
        let r = runner.list().into_iter().find(|r| r.id == id).unwrap();
        if r.status == want {
            return r;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("run never reached {want:?}: {:?}", runner.list());
}

fn req(iid: u64) -> StartFix {
    StartFix {
        project_id: 1,
        mr_iid: iid,
        discussion_ids: vec!["d1".into(), "d2".into()],
        agent: AgentKind::Claude,
        model: None,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn full_flow_pushes_replies_and_cleans_up() {
    let (_tmp, runner, mine, replies) = setup(
        "test -f .tg-dock-task.md || exit 3\necho fixed > b.txt\necho done",
        2,
    );
    let run = runner.start(req(1)).unwrap();
    let waiting = wait_for(&runner, &run.id, RunStatus::AwaitingApproval).await;
    assert!(waiting.diff.as_deref().unwrap().contains("+fixed"));
    assert!(!waiting
        .diff
        .as_deref()
        .unwrap()
        .contains(".tg-dock-task.md"));
    assert_eq!(waiting.mr_reference.as_deref(), Some("bb/app!1"));
    let wt = PathBuf::from(waiting.worktree_path.clone().unwrap());
    assert!(wt.exists());

    assert!(runner.approve(&run.id, true, false, None).await.unwrap());
    let done = runner.list().into_iter().find(|r| r.id == run.id).unwrap();
    assert_eq!(done.status, RunStatus::Done);
    assert_eq!(done.resolved_ids, ["d1", "d2"]);
    assert_eq!(replies.lock().unwrap().len(), 2);
    assert!(!wt.exists());
    git(&["fetch", "-q", "origin"], &mine).unwrap();
    assert_eq!(
        git(&["show", "origin/feature/x:b.txt"], &mine).unwrap(),
        "fixed\n"
    );
    assert!(
        git(&["log", "-1", "--format=%s", "origin/feature/x"], &mine)
            .unwrap()
            .contains("address 2 review comments on bb/app!1 (PAY-1)")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn no_change_fails_and_one_run_per_mr_and_slots() {
    let (_tmp, runner, _mine, _) = setup("sleep 1\necho nothing", 1);
    let run = runner.start(req(1)).unwrap();
    assert!(runner
        .start(req(1))
        .unwrap_err()
        .contains("đang có một phiên"));
    assert!(runner.start(req(2)).unwrap_err().contains("1/1 agent"));
    let failed = wait_for(&runner, &run.id, RunStatus::Failed).await;
    assert_eq!(
        failed.error.as_deref(),
        Some("Agent không thay đổi file nào.")
    );
    runner.dismiss(&run.id).await;
    assert!(runner.list().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn cancel_and_pause_resume() {
    let (_tmp, runner, _mine, _) = setup("echo partial >> b.txt\nsleep 30", 2);
    let run = runner.start(req(1)).unwrap();
    let coding = wait_for(&runner, &run.id, RunStatus::Coding).await;
    // Pause only once the agent has written, so the check below doesn't race the shell.
    let wt = PathBuf::from(coding.worktree_path.clone().unwrap());
    for _ in 0..100 {
        if fs::read_to_string(wt.join("b.txt")).is_ok_and(|s| s.contains("partial")) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    runner.pause(&run.id).unwrap();
    let paused = wait_for(&runner, &run.id, RunStatus::Paused).await;
    let wt = PathBuf::from(paused.worktree_path.unwrap());
    assert!(fs::read_to_string(wt.join("b.txt"))
        .unwrap()
        .contains("partial"));
    runner.resume(&run.id).unwrap();
    wait_for(&runner, &run.id, RunStatus::Coding).await;
    runner.cancel(&run.id).await.unwrap();
    let cancelled = wait_for(&runner, &run.id, RunStatus::Cancelled).await;
    assert!(cancelled.worktree_path.is_none());
    assert!(!wt.exists());
}
