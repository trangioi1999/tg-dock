use std::fs;
use std::path::Path;

use tg_dock_core::git::{
    commit_and_push, count_own_commits, create_worktree, git, remove_worktree, squash_and_push,
    staged_diff, with_repo_lock,
};

fn commit(dir: &Path, file: &str, text: &str) {
    fs::write(dir.join(file), text).unwrap();
    git(&["add", "."], dir).unwrap();
    git(&["commit", "-q", "-m", text], dir).unwrap();
}

fn identity(dir: &Path) {
    git(&["config", "user.email", "a@b"], dir).unwrap();
    git(&["config", "user.name", "a"], dir).unwrap();
}

struct Setup {
    _tmp: tempfile::TempDir,
    author: std::path::PathBuf,
    mine: std::path::PathBuf,
    root: std::path::PathBuf,
}

fn setup() -> Setup {
    let tmp = tempfile::tempdir().unwrap();
    let remote = tmp.path().join("remote.git");
    fs::create_dir_all(&remote).unwrap();
    git(&["init", "-q", "--bare", "-b", "main"], &remote).unwrap();
    let author = tmp.path().join("author");
    git(
        &[
            "clone",
            "-q",
            remote.to_str().unwrap(),
            author.to_str().unwrap(),
        ],
        tmp.path(),
    )
    .unwrap();
    identity(&author);
    commit(&author, "a.txt", "base");
    git(&["push", "-q", "origin", "HEAD:refs/heads/main"], &author).unwrap();
    commit(&author, "b.txt", "feature one");
    git(
        &["push", "-q", "origin", "HEAD:refs/heads/feature/x"],
        &author,
    )
    .unwrap();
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
    identity(&mine);
    let root = tmp.path().join("wt");
    Setup {
        author,
        mine,
        root,
        _tmp: tmp,
    }
}

#[test]
fn fix_is_pushed_with_the_lease_and_refused_when_the_branch_moved() {
    let s = setup();
    let dir = s.root.join("app-mr1");
    let lease = with_repo_lock(&s.mine, || {
        create_worktree(&s.mine, "feature/x", &dir, "tg-dock/lb-1")
    })
    .unwrap();
    assert_eq!(lease.len(), 40);

    fs::write(dir.join("b.txt"), "fixed").unwrap();
    let (diff, stat) = staged_diff(&dir).unwrap();
    assert!(diff.contains("+fixed"));
    assert!(stat.contains("b.txt"));
    let sha = commit_and_push(&dir, "fix: review", "feature/x", &lease).unwrap();
    assert!(!sha.is_empty());

    // Someone pushes after a second worktree is made: its push is refused and the fix stays staged.
    let dir2 = s.root.join("app-mr1-b");
    let lease2 = create_worktree(&s.mine, "feature/x", &dir2, "tg-dock/lb-2").unwrap();
    git(&["pull", "-q", "origin", "feature/x"], &s.author).unwrap();
    commit(&s.author, "c.txt", "teammate");
    git(
        &["push", "-q", "origin", "HEAD:refs/heads/feature/x"],
        &s.author,
    )
    .unwrap();
    fs::write(dir2.join("b.txt"), "second fix").unwrap();
    let err = commit_and_push(&dir2, "fix: again", "feature/x", &lease2).unwrap_err();
    assert!(err.message.contains("feature/x"));
    let (diff2, _) = staged_diff(&dir2).unwrap();
    assert!(diff2.contains("+second fix"));
    assert_eq!(git(&["rev-parse", "HEAD"], &dir2).unwrap().trim(), lease2);

    remove_worktree(&s.mine, &dir2, "tg-dock/lb-2");
    assert!(!dir2.exists());
    assert!(git(&["rev-parse", "--verify", "tg-dock/lb-2"], &s.mine).is_err());
}

#[test]
fn squash_keeps_the_first_message_and_uses_the_lease() {
    let s = setup();
    commit(&s.author, "b.txt", "feature two");
    git(
        &["push", "-q", "origin", "HEAD:refs/heads/feature/x"],
        &s.author,
    )
    .unwrap();
    let dir = s.root.join("sq");
    let lease = create_worktree(&s.mine, "feature/x", &dir, "tg-dock/lb-3").unwrap();
    assert_eq!(count_own_commits(&dir, "main").unwrap(), 2);
    fs::write(dir.join("b.txt"), "fixed").unwrap();
    let (_, squashed) = squash_and_push(&dir, "feature/x", "main", &lease, "fix").unwrap();
    assert_eq!(squashed, 2);
    git(&["fetch", "-q", "origin"], &s.mine).unwrap();
    let log = git(
        &["log", "--format=%s", "origin/main..origin/feature/x"],
        &s.mine,
    )
    .unwrap();
    assert_eq!(log.trim(), "feature one");
}
