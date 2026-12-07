use std::fs;
use std::path::Path;

use tg_dock_core::agent::janitor::{clean_orphans, main_repo_of};
use tg_dock_core::agent::runner::SavedRun;
use tg_dock_core::agent::store::{load, restore_run, write};
use tg_dock_core::config::AgentKind;
use tg_dock_core::git::{create_worktree, git};
use tg_dock_core::models::{ReviewRun, RunStatus};

fn saved(status: RunStatus, worktree: Option<&Path>) -> SavedRun {
    SavedRun {
        run: ReviewRun {
            id: "r1".into(),
            status,
            agent: AgentKind::Claude,
            model: None,
            project_id: 1,
            mr_iid: 2,
            discussion_ids: vec!["d".into()],
            mr_reference: None,
            mr_title: None,
            mr_url: None,
            source_branch: None,
            target_branch: None,
            jira_key: None,
            worktree_path: worktree.map(|p| p.display().to_string()),
            log: vec![],
            diff: None,
            diff_stat: None,
            summary: None,
            commit_sha: None,
            resolved_ids: vec![],
            error: None,
            created_at: "2026-12-07T00:00:00Z".into(),
        },
        repo: None,
        local_branch: "tg-dock/lb-2-r1".into(),
        lease: Some("abc".into()),
        input: None,
        extra: None,
    }
}

#[test]
fn restores_runs_after_a_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let wt = tmp.path();
    let now = "2026-12-07T01:00:00Z";
    assert!(restore_run(saved(RunStatus::Done, None), now).is_none());
    assert!(restore_run(saved(RunStatus::Cancelled, Some(wt)), now).is_none());
    let coding = restore_run(saved(RunStatus::Coding, Some(wt)), now).unwrap();
    assert_eq!(coding.run.status, RunStatus::Paused);
    assert_eq!(coding.run.log.len(), 1);
    let pushing = restore_run(saved(RunStatus::Pushing, Some(wt)), now).unwrap();
    assert_eq!(pushing.run.status, RunStatus::Failed);
    let gone = restore_run(
        saved(RunStatus::AwaitingApproval, Some(&wt.join("gone"))),
        now,
    )
    .unwrap();
    assert_eq!(gone.run.status, RunStatus::Failed);
    assert!(gone.run.worktree_path.is_none());
    assert_eq!(
        restore_run(saved(RunStatus::Preparing, None), now)
            .unwrap()
            .run
            .status,
        RunStatus::Failed
    );
    assert_eq!(
        restore_run(saved(RunStatus::AwaitingApproval, Some(wt)), now)
            .unwrap()
            .run
            .status,
        RunStatus::AwaitingApproval
    );

    let file = tmp.path().join("state/runs.json");
    write(&file, &[saved(RunStatus::Coding, Some(wt))]).unwrap();
    assert_eq!(load(&file).len(), 1);
    fs::write(&file, "{\"version\":9,\"runs\":[]}").unwrap();
    assert!(load(&file).is_empty());
    assert!(load(&tmp.path().join("missing.json")).is_empty());
}

#[test]
fn janitor_removes_clean_orphans_only() {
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
    fs::write(mine.join("a.txt"), "x").unwrap();
    git(&["add", "."], &mine).unwrap();
    git(&["commit", "-q", "-m", "x"], &mine).unwrap();
    git(&["push", "-q", "origin", "HEAD:refs/heads/main"], &mine).unwrap();

    let root = tmp.path().join("wt");
    let clean = root.join("bb-app/lb-1-aaa");
    let dirty = root.join("bb-app/lb-2-bbb");
    let used = root.join("bb-app/lb-3-ccc");
    let ide = root.join("bb-app/mr-4");
    for (dir, branch) in [
        (&clean, "tg-dock/lb-1-aaa"),
        (&dirty, "tg-dock/lb-2-bbb"),
        (&used, "tg-dock/lb-3-ccc"),
        (&ide, "tg-dock/mr-4"),
    ] {
        create_worktree(&mine, "main", dir, branch).unwrap();
    }
    assert_eq!(
        main_repo_of(&clean).unwrap().canonicalize().unwrap(),
        mine.canonicalize().unwrap()
    );
    fs::write(dirty.join("a.txt"), "changed").unwrap();

    let result = clean_orphans(&root, std::slice::from_ref(&used));
    assert_eq!(result.removed, 1);
    assert_eq!(result.kept_with_changes, vec![dirty.clone()]);
    assert!(!clean.exists() && dirty.exists() && used.exists() && ide.exists());
    assert!(git(&["rev-parse", "--verify", "tg-dock/lb-1-aaa"], &mine).is_err());
}
