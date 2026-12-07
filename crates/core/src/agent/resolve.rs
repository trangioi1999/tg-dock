//! Full path of an agent CLI. An app started from the Dock or Start menu may not have the PATH the
//! user's shell sets, so the usual install folders are searched as well.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use ts_rs::TS;

use crate::config::AgentConfig;
use crate::repos::{expand_home, home_dir};

/// Folders where Claude Code, kiro-cli and npm/Homebrew put commands.
fn usual_folders(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join(".local/bin"),
        home.join(".claude/local"),
        home.join(".npm-global/bin"),
        home.join(".bun/bin"),
        home.join(".volta/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]
}

pub fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

/// Absolute path of `command`, or `None` when it is not found.
pub fn resolve_command(
    command: &str,
    path_var: Option<&str>,
    home: Option<&Path>,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<PathBuf> {
    if command.trim().is_empty() {
        return None;
    }
    if command.starts_with("~/") {
        let p = expand_home(command);
        return exists(&p).then_some(p);
    }
    let as_path = Path::new(command);
    if as_path.is_absolute() || command.contains('/') || command.contains('\\') {
        return exists(as_path).then(|| as_path.to_path_buf());
    }
    let mut folders: Vec<PathBuf> = path_var
        .map(|p| std::env::split_paths(p).collect())
        .unwrap_or_default();
    if let Some(home) = home {
        folders.extend(usual_folders(home));
    }
    let names: Vec<String> = if cfg!(windows) {
        vec![
            format!("{command}.exe"),
            format!("{command}.cmd"),
            command.to_string(),
        ]
    } else {
        vec![command.to_string()]
    };
    folders
        .iter()
        .flat_map(|f| names.iter().map(move |n| f.join(n)))
        .find(|c| exists(c))
}

/// Result of looking for one agent.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AgentProbe {
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct AgentDetect {
    pub claude: AgentProbe,
    pub kiro: AgentProbe,
}

const VERSION_TIMEOUT: Duration = Duration::from_secs(8);

/// `<path> --version`, first line, within a few seconds.
fn version_of(path: &Path) -> Result<String, String> {
    let (tx, rx) = mpsc::channel();
    let path = path.to_path_buf();
    thread::spawn(move || {
        let out = crate::git::no_window(&mut Command::new(&path))
            .arg("--version")
            .stdin(Stdio::null())
            .output();
        let _ = tx.send(out);
    });
    match rx.recv_timeout(VERSION_TIMEOUT) {
        Ok(Ok(out)) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            Ok(text.lines().next().unwrap_or("").trim().to_string())
        }
        Ok(Ok(out)) => Err(format!(
            "--version lỗi: {}",
            String::from_utf8_lossy(&out.stderr)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
        )),
        Ok(Err(e)) => Err(format!("Không chạy được: {e}")),
        Err(_) => Err("Không trả lời --version sau 8 giây".to_string()),
    }
}

pub fn probe(command: &str) -> AgentProbe {
    let path_var = std::env::var("PATH").ok();
    let home = home_dir();
    match resolve_command(
        command,
        path_var.as_deref(),
        home.as_deref(),
        &is_executable,
    ) {
        None => AgentProbe {
            command: command.to_string(),
            path: None,
            version: None,
            error: Some(format!(
                "Không tìm thấy lệnh {command} trong PATH hay các thư mục cài đặt thường gặp."
            )),
        },
        Some(path) => {
            let (version, error) = match version_of(&path) {
                Ok(v) => (Some(v), None),
                Err(e) => (None, Some(e)),
            };
            AgentProbe {
                command: command.to_string(),
                path: Some(path.display().to_string()),
                version,
                error,
            }
        }
    }
}

/// Look for both agents (blocking: run it off the async runtime).
pub fn detect(config: &AgentConfig) -> AgentDetect {
    AgentDetect {
        claude: probe(&config.claude.command),
        kiro: probe(&config.kiro.command),
    }
}
