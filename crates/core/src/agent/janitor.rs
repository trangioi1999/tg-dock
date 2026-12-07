//! Clean up review-fix worktrees (`<root>/<project>/lb-*`) that no run uses any more, e.g. left by
//! a crash or by deleting the run file. A worktree with changes never pushed is kept and reported.

use std::path::{Path, PathBuf};

use super::prompt::TASK_FILE;
use crate::git::{git, with_repo_lock};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OrphanCleanup {
    pub removed: usize,
    pub kept_with_changes: Vec<PathBuf>,
}

/// The main repo of a worktree, from its `.git` file ("gitdir: <repo>/.git/worktrees/<name>").
pub fn main_repo_of(dir: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(dir.join(".git")).ok()?;
    let gitdir = text
        .lines()
        .find_map(|l| l.strip_prefix("gitdir:"))?
        .trim()
        .replace('\\', "/");
    let (repo, _) = gitdir.rsplit_once("/.git/worktrees/")?;
    Some(PathBuf::from(repo))
}

/// Uncommitted changes other than the task file.
pub fn has_changes(dir: &Path) -> bool {
    git(&["status", "--porcelain"], dir)
        .map(|s| {
            s.lines()
                .any(|l| !l.trim().is_empty() && !l.ends_with(TASK_FILE))
        })
        .unwrap_or(false)
}

fn review_dirs(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for slug in std::fs::read_dir(root).into_iter().flatten().flatten() {
        for item in std::fs::read_dir(slug.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if is_dir && item.file_name().to_string_lossy().starts_with("lb-") {
                out.push(item.path());
            }
        }
    }
    out
}

pub fn clean_orphans(root: &Path, in_use: &[PathBuf]) -> OrphanCleanup {
    let mut result = OrphanCleanup::default();
    for dir in review_dirs(root) {
        if in_use.iter().any(|u| u == &dir) {
            continue;
        }
        let repo = main_repo_of(&dir).filter(|r| r.exists());
        if let Some(repo) = &repo {
            if has_changes(&dir) {
                result.kept_with_changes.push(dir);
                continue;
            }
            let branch = git(&["rev-parse", "--abbrev-ref", "HEAD"], &dir).unwrap_or_default();
            let branch = branch.trim().to_string();
            with_repo_lock(repo, || {
                let _ = git(
                    &["worktree", "remove", "--force", &dir.to_string_lossy()],
                    repo,
                );
                if branch.starts_with("tg-dock/lb-") {
                    let _ = git(&["branch", "-D", "--quiet", &branch], repo);
                }
            });
        }
        let _ = std::fs::remove_dir_all(&dir);
        if let Some(repo) = &repo {
            with_repo_lock(repo, || {
                let _ = git(&["worktree", "prune"], repo);
            });
        }
        result.removed += 1;
    }
    result
}
