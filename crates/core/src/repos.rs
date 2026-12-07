//! Local checkouts ↔ GitLab projects (`config.repos`): scan a folder for repos, and check that a
//! saved link still points at a repo whose origin is that project.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;

use crate::config::RepoLink;
use crate::git::{origin_url, parse_remote_path, remote_host};

/// How deep `scan` looks below the chosen folder.
pub const SCAN_DEPTH: usize = 3;
/// Folders never entered while scanning.
const SKIP: &[&str] = &["node_modules", "target", "vendor", "dist", "build", ".venv"];

/// `~/x` → `$HOME/x`.
pub fn expand_home(path: &str) -> PathBuf {
    match (path.strip_prefix("~/"), home_dir()) {
        (Some(rest), Some(home)) => home.join(rest),
        _ if path == "~" => home_dir().unwrap_or_else(|| PathBuf::from(path)),
        _ => PathBuf::from(path),
    }
}

pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

/// A repo found by `scan`.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RepoCandidate {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub remote: Option<String>,
    /// Project path from origin, e.g. "bb/payment-service".
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub project: Option<String>,
    /// Origin is on the configured GitLab host and the project is configured (or in a configured group).
    pub known: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RepoState {
    /// Origin matches the project.
    Ok,
    /// The folder does not exist.
    Missing,
    /// The folder is not a git repo, or has no origin.
    NotGit,
    /// Origin points at another project.
    Mismatch,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RepoStatus {
    pub path: String,
    pub project: String,
    pub state: RepoState,
    /// Project origin points at, when it is another one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub actual: Option<String>,
}

/// What `scan` compares remotes against.
#[derive(Debug, Clone, Default)]
pub struct KnownProjects {
    pub gitlab_host: Option<String>,
    pub projects: Vec<String>,
    pub groups: Vec<String>,
}

impl KnownProjects {
    fn knows(&self, host: Option<&str>, project: &str) -> bool {
        if let (Some(want), Some(got)) = (&self.gitlab_host, host) {
            if !want.eq_ignore_ascii_case(got) {
                return false;
            }
        }
        let p = project.to_lowercase();
        self.projects.iter().any(|x| x.to_lowercase() == p)
            || self
                .groups
                .iter()
                .any(|g| p.starts_with(&format!("{}/", g.to_lowercase())))
    }
}

/// Git repos under `dir` (the folder itself included), at most `SCAN_DEPTH` levels down, by path.
pub fn scan(dir: &Path, known: &KnownProjects) -> Vec<RepoCandidate> {
    let mut found = Vec::new();
    walk(dir, 0, &mut found);
    found.sort();
    found
        .into_iter()
        .map(|path| {
            let remote = origin_url(&path);
            let project = remote.as_deref().and_then(parse_remote_path);
            let host = remote.as_deref().and_then(remote_host);
            let is_known = project
                .as_deref()
                .is_some_and(|p| known.knows(host.as_deref(), p));
            RepoCandidate {
                path: path.display().to_string(),
                remote,
                project,
                known: is_known,
            }
        })
        .collect()
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if dir.join(".git").exists() {
        out.push(dir.to_path_buf());
        return; // no repos inside repos (submodules are not offered)
    }
    if depth >= SCAN_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || SKIP.contains(&name.as_ref()) {
            continue;
        }
        // Do not follow symlinks (loops, other disks).
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            walk(&entry.path(), depth + 1, out);
        }
    }
}

/// Whether a saved link still holds.
pub fn status(link: &RepoLink) -> RepoStatus {
    let path = expand_home(&link.path);
    let (state, actual) = if !path.is_dir() {
        (RepoState::Missing, None)
    } else {
        match origin_url(&path).as_deref().and_then(parse_remote_path) {
            None => (RepoState::NotGit, None),
            Some(p) if p.eq_ignore_ascii_case(&link.project) => (RepoState::Ok, None),
            Some(p) => (RepoState::Mismatch, Some(p)),
        }
    };
    RepoStatus {
        path: link.path.clone(),
        project: link.project.clone(),
        state,
        actual,
    }
}

/// The local repo of a project, re-checking that its origin still matches.
pub fn find_repo(repos: &[RepoLink], project: &str) -> Option<PathBuf> {
    repos
        .iter()
        .filter(|r| r.project.eq_ignore_ascii_case(project))
        .find(|r| status(r).state == RepoState::Ok)
        .map(|r| expand_home(&r.path))
}
