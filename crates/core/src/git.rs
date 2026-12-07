//! The git CLI (as TaskPilot): arguments are always passed as an array, never through a shell.
//! Prompts are disabled so a missing credential fails instead of hanging.

use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
#[error("{message}")]
pub struct GitError {
    pub message: String,
}

impl GitError {
    fn new(message: impl Into<String>) -> Self {
        GitError {
            message: message.into(),
        }
    }
}

/// Run `git <args>` in `cwd` and return stdout.
pub fn git(args: &[&str], cwd: &Path) -> Result<String, GitError> {
    let out = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| GitError::new(format!("Không chạy được git: {e}")))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(GitError::new(if err.is_empty() {
            format!("git {} lỗi ({})", args.first().unwrap_or(&""), out.status)
        } else {
            err
        }))
    }
}

/// Top folder of the repo containing `path`.
pub fn toplevel(path: &Path) -> Result<PathBuf, GitError> {
    Ok(PathBuf::from(
        git(&["rev-parse", "--show-toplevel"], path)?.trim(),
    ))
}

/// URL of `origin`, if the repo has one.
pub fn origin_url(repo: &Path) -> Option<String> {
    git(&["remote", "get-url", "origin"], repo)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Project path from a remote URL: `git@host:group/app.git`, `ssh://git@host:22/group/app.git`
/// and `https://host/group/app.git` all give `group/app`.
pub fn parse_remote_path(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches('/');
    let trimmed = trimmed
        .strip_suffix(".git")
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    if !trimmed.contains("://") {
        // scp-like syntax: user@host:path
        let (user_host, path) = trimmed.split_once(':')?;
        if !user_host.contains('@') || path.starts_with("//") {
            return None;
        }
        let path = path.trim_start_matches('/');
        return (!path.is_empty()).then(|| path.to_string());
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    let path = parsed.path().trim_start_matches('/');
    (!path.is_empty()).then(|| path.to_string())
}

/// Host of a remote URL (both scp-like and URL forms).
pub fn remote_host(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if !trimmed.contains("://") {
        let (user_host, _) = trimmed.split_once(':')?;
        return user_host.split_once('@').map(|(_, h)| h.to_lowercase());
    }
    url::Url::parse(trimmed)
        .ok()?
        .host_str()
        .map(|h| h.to_lowercase())
}

/// "bb/payment-service" → "bb-payment-service" (a folder name).
pub fn project_slug(project: &str) -> String {
    project
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

/// A worktree at `dir` on local branch `local` that follows `origin/<source>`: created from a fresh
/// fetch, or brought up to date with `pull --ff-only` when it is already there.
pub fn ensure_branch_worktree(
    repo: &Path,
    dir: &Path,
    source: &str,
    local: &str,
) -> Result<(), GitError> {
    if dir.join(".git").exists() {
        git(&["pull", "--ff-only", "--quiet"], dir).map_err(|e| {
            GitError::new(format!(
                "Không cập nhật được worktree {} (pull --ff-only): {}",
                dir.display(),
                e.message
            ))
        })?;
        return Ok(());
    }
    git(&["fetch", "--quiet", "origin", source], repo)?;
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            GitError::new(format!("Không tạo được thư mục {}: {e}", parent.display()))
        })?;
    }
    let dir_s = dir.to_string_lossy();
    let start = format!("origin/{source}");
    git(
        &["worktree", "add", "--quiet", "-B", local, &dir_s, &start],
        repo,
    )?;
    git(
        &[
            "branch",
            "--quiet",
            &format!("--set-upstream-to={start}"),
            local,
        ],
        dir,
    )?;
    Ok(())
}
