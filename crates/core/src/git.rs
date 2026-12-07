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

/// Windows: start a console program without flashing a console window (the app is a GUI
/// process, so every child console program would otherwise get its own window).
pub fn no_window(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Run `git <args>` in `cwd` and return stdout.
pub fn git(args: &[&str], cwd: &Path) -> Result<String, GitError> {
    let out = no_window(&mut Command::new("git"))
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

// ---------------------------------------------------------------------------
// Agent runs: worktree of an MR branch, staged diff, commit + push with a lease.
// ---------------------------------------------------------------------------

/// One lock per repo: worktrees share the repo's `.git`, so git steps that write (fetch, worktree
/// add/remove, push) take turns. Agents themselves still run in parallel.
pub fn repo_lock(repo: &Path) -> std::sync::Arc<std::sync::Mutex<()>> {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex, OnceLock};
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let key = repo.canonicalize().unwrap_or_else(|_| repo.to_path_buf());
    LOCKS
        .get_or_init(Default::default)
        .lock()
        .expect("repo locks")
        .entry(key)
        .or_default()
        .clone()
}

/// Run `f` holding the repo's lock.
pub fn with_repo_lock<T>(repo: &Path, f: impl FnOnce() -> T) -> T {
    let lock = repo_lock(repo);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

/// Worktree at `dir` of `origin/<source>` on local branch `local`. Returns the remote head it
/// started from: the lease a later push must match.
pub fn create_worktree(
    repo: &Path,
    source: &str,
    dir: &Path,
    local: &str,
) -> Result<String, GitError> {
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
    Ok(git(&["rev-parse", "HEAD"], dir)?.trim().to_string())
}

/// Stage everything and return `(diff, stat)` of what would be committed.
pub fn staged_diff(dir: &Path) -> Result<(String, String), GitError> {
    git(&["add", "-A"], dir)?;
    let diff = git(&["diff", "--cached", "--no-color"], dir)?;
    let stat = git(&["diff", "--cached", "--stat", "--no-color"], dir)?;
    Ok((diff, stat.trim().to_string()))
}

fn commit_all(dir: &Path, message: &str) -> Result<String, GitError> {
    git(&["add", "-A"], dir)?;
    git(&["commit", "--quiet", "-m", message], dir)?;
    Ok(git(&["rev-parse", "--short", "HEAD"], dir)?
        .trim()
        .to_string())
}

fn push_with_lease(dir: &Path, branch: &str, lease: &str) -> Result<(), GitError> {
    git(
        &[
            "push",
            "--quiet",
            &format!("--force-with-lease=refs/heads/{branch}:{lease}"),
            "origin",
            &format!("HEAD:refs/heads/{branch}"),
        ],
        dir,
    )
    .map(|_| ())
    .map_err(|e| {
        GitError::new(format!(
            "Không push được lên {branch}: nhánh trên GitLab đã đổi kể từ lúc tạo worktree, hoặc bị từ chối ({}).",
            e.message
        ))
    })
}

/// Commit everything and push on top of `branch`, only if the remote is still at `lease`. On a
/// refused push the commit is undone (changes stay staged) so the user can try again.
pub fn commit_and_push(
    dir: &Path,
    message: &str,
    branch: &str,
    lease: &str,
) -> Result<String, GitError> {
    let sha = commit_all(dir, message)?;
    if let Err(e) = push_with_lease(dir, branch, lease) {
        let _ = git(&["reset", "--soft", "--quiet", "HEAD~1"], dir);
        return Err(e);
    }
    Ok(sha)
}

/// The branch's own commits since it left `target`: `(merge base, messages oldest first)`.
fn own_commits(dir: &Path, target: &str) -> Result<(String, Vec<String>), GitError> {
    git(&["fetch", "--quiet", "origin", target], dir)?;
    let base = git(&["merge-base", "HEAD", &format!("origin/{target}")], dir)?
        .trim()
        .to_string();
    let log = git(
        &[
            "log",
            "--reverse",
            "--format=%B%x00",
            &format!("{base}..HEAD"),
        ],
        dir,
    )?;
    let messages = log
        .split('\0')
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .collect();
    Ok((base, messages))
}

pub fn count_own_commits(dir: &Path, target: &str) -> Result<usize, GitError> {
    Ok(own_commits(dir, target)?.1.len())
}

/// Squash the branch's own commits and the staged fix into one commit (keeping the first commit's
/// message, else `fallback`) and force-push it with the lease. Returns `(short sha, squashed)`.
pub fn squash_and_push(
    dir: &Path,
    source: &str,
    target: &str,
    lease: &str,
    fallback: &str,
) -> Result<(String, usize), GitError> {
    git(&["add", "-A"], dir)?;
    let original = git(&["rev-parse", "HEAD"], dir)?.trim().to_string();
    let (base, messages) = own_commits(dir, target)?;
    git(&["reset", "--soft", "--quiet", &base], dir)?;
    let message = messages.first().map(String::as_str).unwrap_or(fallback);
    git(&["commit", "--quiet", "-m", message], dir)?;
    let sha = git(&["rev-parse", "--short", "HEAD"], dir)?
        .trim()
        .to_string();
    if let Err(e) = push_with_lease(dir, source, lease) {
        // Back to the branch as it was, the fix staged again.
        let _ = git(&["reset", "--soft", "--quiet", &original], dir);
        return Err(e);
    }
    Ok((sha, messages.len()))
}

/// Remove a worktree and its local branch (errors ignored: it may be gone already).
pub fn remove_worktree(repo: &Path, dir: &Path, local: &str) {
    let dir_s = dir.to_string_lossy();
    let _ = git(&["worktree", "remove", "--force", &dir_s], repo);
    let _ = git(&["branch", "-D", "--quiet", local], repo);
    let _ = std::fs::remove_dir_all(dir);
    let _ = git(&["worktree", "prune"], repo);
}
