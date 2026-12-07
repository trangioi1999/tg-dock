use std::fs;
use std::path::{Path, PathBuf};

use tg_dock_core::agent::resolve::resolve_command;
use tg_dock_core::config::RepoLink;
use tg_dock_core::git::{git, parse_remote_path, remote_host};
use tg_dock_core::repos::{find_repo, scan, status, KnownProjects, RepoState};
use tg_dock_core::worktrees::{clean, usage};

fn init_repo(dir: &Path, origin: Option<&str>) {
    fs::create_dir_all(dir).unwrap();
    git(&["init", "-q"], dir).unwrap();
    if let Some(url) = origin {
        git(&["remote", "add", "origin", url], dir).unwrap();
    }
}

#[test]
fn parses_remote_urls() {
    assert_eq!(
        parse_remote_path("git@gitlab.acme.vn:bb/payment-service.git").as_deref(),
        Some("bb/payment-service")
    );
    assert_eq!(
        parse_remote_path("ssh://git@gitlab.acme.vn:2222/bb/sub/app.git").as_deref(),
        Some("bb/sub/app")
    );
    assert_eq!(
        parse_remote_path("https://gitlab.acme.vn/bb/app/").as_deref(),
        Some("bb/app")
    );
    assert_eq!(parse_remote_path("https://gitlab.acme.vn/"), None);
    assert_eq!(parse_remote_path("not a url"), None);
    assert_eq!(
        remote_host("git@GitLab.acme.vn:bb/app.git").as_deref(),
        Some("gitlab.acme.vn")
    );
    assert_eq!(
        remote_host("https://gitlab.acme.vn/bb/app").as_deref(),
        Some("gitlab.acme.vn")
    );
}

#[test]
fn scans_repos_and_matches_projects() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    init_repo(
        &root.join("pay"),
        Some("git@gitlab.acme.vn:bb/payment-service.git"),
    );
    init_repo(
        &root.join("work/inv"),
        Some("https://gitlab.acme.vn/bb/platform/inventory.git"),
    );
    init_repo(&root.join("gh"), Some("git@github.com:me/dotfiles.git"));
    init_repo(&root.join("local"), None);
    init_repo(
        &root.join("node_modules/x"),
        Some("git@gitlab.acme.vn:bb/x.git"),
    );
    init_repo(
        &root.join("a/b/c/d/deep"),
        Some("git@gitlab.acme.vn:bb/deep.git"),
    );

    let known = KnownProjects {
        gitlab_host: Some("gitlab.acme.vn".into()),
        projects: vec!["bb/payment-service".into()],
        groups: vec!["bb/platform".into()],
    };
    let found = scan(root, &known);
    let names: Vec<(String, Option<String>, bool)> = found
        .iter()
        .map(|c| {
            (
                Path::new(&c.path)
                    .strip_prefix(root)
                    .unwrap()
                    .display()
                    .to_string(),
                c.project.clone(),
                c.known,
            )
        })
        .collect();
    assert_eq!(
        names,
        vec![
            ("gh".to_string(), Some("me/dotfiles".to_string()), false),
            ("local".to_string(), None, false),
            (
                "pay".to_string(),
                Some("bb/payment-service".to_string()),
                true
            ),
            (
                "work/inv".to_string(),
                Some("bb/platform/inventory".to_string()),
                true
            ),
        ]
    );
}

#[test]
fn checks_saved_links() {
    let tmp = tempfile::tempdir().unwrap();
    let pay = tmp.path().join("pay");
    init_repo(&pay, Some("git@gitlab.acme.vn:bb/payment-service.git"));
    let plain = tmp.path().join("plain");
    fs::create_dir_all(&plain).unwrap();
    let link = |path: &Path, project: &str| RepoLink {
        path: path.display().to_string(),
        project: project.into(),
    };

    assert_eq!(
        status(&link(&pay, "BB/Payment-Service")).state,
        RepoState::Ok
    );
    let other = status(&link(&pay, "bb/other"));
    assert_eq!(
        (other.state, other.actual.as_deref()),
        (RepoState::Mismatch, Some("bb/payment-service"))
    );
    assert_eq!(status(&link(&plain, "bb/x")).state, RepoState::NotGit);
    assert_eq!(
        status(&link(&tmp.path().join("gone"), "bb/x")).state,
        RepoState::Missing
    );

    let repos = vec![link(&pay, "bb/other"), link(&pay, "bb/payment-service")];
    assert_eq!(find_repo(&repos, "bb/payment-service"), Some(pay.clone()));
    assert_eq!(find_repo(&repos, "bb/other"), None);
}

#[test]
fn resolves_commands() {
    let exists =
        |p: &Path| p == Path::new("/home/me/.local/bin/claude") || p == Path::new("/usr/bin/git");
    let home = PathBuf::from("/home/me");
    assert_eq!(
        resolve_command("claude", Some("/usr/bin"), Some(&home), &exists),
        Some(PathBuf::from("/home/me/.local/bin/claude"))
    );
    assert_eq!(
        resolve_command("git", Some("/usr/bin"), Some(&home), &exists),
        Some(PathBuf::from("/usr/bin/git"))
    );
    assert_eq!(
        resolve_command("kiro-cli", Some("/usr/bin"), Some(&home), &exists),
        None
    );
    assert_eq!(
        resolve_command("/usr/bin/git", None, None, &exists),
        Some(PathBuf::from("/usr/bin/git"))
    );
    assert_eq!(resolve_command("", None, None, &exists), None);
}

#[test]
fn measures_and_cleans_worktrees() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("wt");
    let repo = tmp.path().join("repo");
    init_repo(&repo, Some("git@gitlab.acme.vn:bb/app.git"));
    git(
        &[
            "-c",
            "user.email=a@b",
            "-c",
            "user.name=a",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "init",
        ],
        &repo,
    )
    .unwrap();
    let keep = root.join("bb-app/fix-1-abc");
    let stale = root.join("bb-app/mr-7");
    fs::create_dir_all(root.join("bb-app")).unwrap();
    git(&["worktree", "add", "-q", keep.to_str().unwrap()], &repo).unwrap();
    git(
        &["worktree", "add", "-q", "--detach", stale.to_str().unwrap()],
        &repo,
    )
    .unwrap();
    fs::write(stale.join("big.txt"), vec![b'x'; 4096]).unwrap();
    git(&["add", "."], &stale).unwrap();
    git(
        &[
            "-c",
            "user.email=a@b",
            "-c",
            "user.name=a",
            "commit",
            "-q",
            "-m",
            "big",
        ],
        &stale,
    )
    .unwrap();
    // A worktree holding changes never pushed is kept by the clean-up.
    let dirty = root.join("bb-app/mr-8");
    git(
        &["worktree", "add", "-q", "--detach", dirty.to_str().unwrap()],
        &repo,
    )
    .unwrap();
    fs::write(dirty.join("wip.txt"), "wip").unwrap();

    let root_s = root.display().to_string();
    let before = usage(&root_s);
    assert_eq!(before.count, 3);
    assert!(before.bytes >= 4096);

    let links = vec![RepoLink {
        path: repo.display().to_string(),
        project: "bb/app".into(),
    }];
    let result = clean(&root_s, std::slice::from_ref(&keep), &links);
    assert_eq!((result.removed, result.kept), (1, 2));
    assert!(result.freed_bytes >= 4096, "{result:?}");
    assert!(result.errors.is_empty(), "{result:?}");
    assert!(keep.exists() && dirty.exists() && !stale.exists());
    let listed = git(&["worktree", "list"], &repo).unwrap();
    assert!(!listed.contains("mr-7"), "{listed}");
    assert_eq!(usage(&root_s).count, 2);
    assert_eq!(
        usage(&tmp.path().join("none").display().to_string()).count,
        0
    );
}

#[test]
fn creates_and_updates_mr_worktrees() {
    use tg_dock_core::git::{ensure_branch_worktree, project_slug};
    let tmp = tempfile::tempdir().unwrap();
    let remote = tmp.path().join("remote.git");
    fs::create_dir_all(&remote).unwrap();
    git(&["init", "-q", "--bare"], &remote).unwrap();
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
    let commit = |dir: &Path, msg: &str| {
        fs::write(dir.join("f.txt"), msg).unwrap();
        git(&["add", "."], dir).unwrap();
        git(
            &[
                "-c",
                "user.email=a@b",
                "-c",
                "user.name=a",
                "commit",
                "-q",
                "-m",
                msg,
            ],
            dir,
        )
        .unwrap();
    };
    commit(&author, "one");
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
    let dir = tmp
        .path()
        .join("wt")
        .join(project_slug("bb/app"))
        .join("mr-7");
    ensure_branch_worktree(&mine, &dir, "feature/x", "tg-dock/mr-7").unwrap();
    assert_eq!(fs::read_to_string(dir.join("f.txt")).unwrap(), "one");

    commit(&author, "two");
    git(
        &["push", "-q", "origin", "HEAD:refs/heads/feature/x"],
        &author,
    )
    .unwrap();
    ensure_branch_worktree(&mine, &dir, "feature/x", "tg-dock/mr-7").unwrap();
    assert_eq!(fs::read_to_string(dir.join("f.txt")).unwrap(), "two");

    assert!(
        ensure_branch_worktree(&mine, &tmp.path().join("wt/other"), "nope", "tg-dock/mr-8")
            .is_err()
    );
    assert_eq!(project_slug("bb/platform/app"), "bb-platform-app");
}
