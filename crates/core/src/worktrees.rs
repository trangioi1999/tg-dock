//! Worktrees made under `review.worktreeRoot`: how much room they take, and cleaning up the ones no
//! run holds any more (then `git worktree prune` in each local repo so git forgets them).

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;

use crate::config::RepoLink;
use crate::git::git;
use crate::repos::expand_home;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorktreeUsage {
    pub root: String,
    /// Worktree folders (`<root>/<project-slug>/<name>`).
    pub count: u32,
    #[ts(type = "number")]
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CleanResult {
    pub removed: u32,
    pub kept: u32,
    #[ts(type = "number")]
    pub freed_bytes: u64,
    pub errors: Vec<String>,
}

fn size_of(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.is_dir() {
        fs::read_dir(path)
            .map(|it| it.flatten().map(|e| size_of(&e.path())).sum())
            .unwrap_or(0)
    } else {
        meta.len()
    }
}

/// Worktree folders: the second level under the root.
fn worktree_dirs(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(slugs) = fs::read_dir(root) else {
        return out;
    };
    for slug in slugs
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
    {
        if let Ok(items) = fs::read_dir(slug.path()) {
            out.extend(
                items
                    .flatten()
                    .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                    .map(|e| e.path()),
            );
        }
    }
    out.sort();
    out
}

pub fn usage(root: &str) -> WorktreeUsage {
    let dir = expand_home(root);
    let dirs = worktree_dirs(&dir);
    WorktreeUsage {
        root: root.to_string(),
        count: dirs.len() as u32,
        bytes: dirs.iter().map(|d| size_of(d)).sum(),
    }
}

/// Remove every worktree folder not in `keep`, then prune worktree records in `repos`.
pub fn clean(root: &str, keep: &[PathBuf], repos: &[RepoLink]) -> CleanResult {
    let dir = expand_home(root);
    let mut result = CleanResult {
        removed: 0,
        kept: 0,
        freed_bytes: 0,
        errors: Vec::new(),
    };
    for path in worktree_dirs(&dir) {
        // Held by a run, or holding changes that were never pushed: keep.
        if keep.iter().any(|k| k == &path) || crate::agent::janitor::has_changes(&path) {
            result.kept += 1;
            continue;
        }
        let size = size_of(&path);
        match fs::remove_dir_all(&path) {
            Ok(()) => {
                result.removed += 1;
                result.freed_bytes += size;
            }
            Err(e) => result.errors.push(format!("{}: {e}", path.display())),
        }
    }
    // Empty project folders go too.
    if let Ok(slugs) = fs::read_dir(&dir) {
        for slug in slugs.flatten() {
            let _ = fs::remove_dir(slug.path());
        }
    }
    for repo in repos {
        let path = expand_home(&repo.path);
        if path.is_dir() {
            if let Err(e) = git(&["worktree", "prune"], &path) {
                result.errors.push(format!("{}: {e}", repo.path));
            }
        }
    }
    result
}
