//! Run a coding agent (Claude Code or kiro-cli) headless in a worktree: arguments from the config,
//! output streamed as readable lines, a timeout, and cancel. Stopping kills the whole process tree.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::config::{AgentConfig, AgentKind};

/// Arguments for the agent: `{prompt}` in the template is replaced; without it the prompt goes
/// last. Claude gets `--model` when a model is chosen and the template has none.
pub fn build_args(
    kind: AgentKind,
    config: &AgentConfig,
    model: Option<&str>,
    prompt: &str,
) -> Vec<String> {
    let template = match kind {
        AgentKind::Claude => &config.claude.args,
        AgentKind::Kiro => &config.kiro.args,
    };
    let mut args: Vec<String> = template
        .iter()
        .map(|a| a.replace("{prompt}", prompt))
        .collect();
    if kind == AgentKind::Claude && !template.iter().any(|a| a == "--model") {
        if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
            args.push("--model".into());
            args.push(m.to_string());
        }
    }
    if !template.iter().any(|a| a.contains("{prompt}")) {
        args.push(prompt.to_string());
    }
    args
}

pub fn command_of(kind: AgentKind, config: &AgentConfig) -> &str {
    match kind {
        AgentKind::Claude => &config.claude.command,
        AgentKind::Kiro => &config.kiro.command,
    }
}

/// cmd.exe quoting, used only for Windows `.cmd`/`.bat` shims (npm CLIs).
pub fn quote_for_cmd(arg: &str) -> String {
    if arg.is_empty() || arg.chars().any(|c| " \t\"&|<>^()%!,;".contains(c)) {
        format!("\"{}\"", arg.replace('"', "\"\""))
    } else {
        arg.to_string()
    }
}

fn first_line(text: &str, max: usize) -> String {
    text.trim()
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(max)
        .collect()
}

/// One readable line from a Claude Code stream-json event; `None` for noise.
pub fn summarize_claude_event(line: &str) -> Option<String> {
    let Ok(event) = serde_json::from_str::<Value>(line) else {
        let t = line.trim();
        return (!t.is_empty()).then(|| t.to_string());
    };
    match event.get("type").and_then(Value::as_str) {
        Some("assistant") => {
            let parts: Vec<String> = event
                .pointer("/message/content")
                .and_then(Value::as_array)?
                .iter()
                .filter_map(|c| match c.get("type").and_then(Value::as_str) {
                    Some("text") => c
                        .get("text")
                        .and_then(Value::as_str)
                        .map(|t| first_line(t, 200))
                        .filter(|t| !t.is_empty()),
                    Some("tool_use") => {
                        let name = c.get("name").and_then(Value::as_str).unwrap_or("tool");
                        let input = c.get("input");
                        let target = ["file_path", "path", "pattern", "command"]
                            .iter()
                            .find_map(|k| input.and_then(|i| i.get(*k)).and_then(Value::as_str));
                        Some(match target {
                            Some(t) => {
                                format!("> {name} {}", t.chars().take(120).collect::<String>())
                            }
                            None => format!("> {name}"),
                        })
                    }
                    _ => None,
                })
                .collect();
            (!parts.is_empty()).then(|| parts.join(" · "))
        }
        Some("result") => {
            let error = event
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let turns = event
                .get("num_turns")
                .and_then(Value::as_u64)
                .map_or("?".to_string(), |n| n.to_string());
            let result = event
                .get("result")
                .and_then(Value::as_str)
                .map(|r| format!(": {}", first_line(r, 300)))
                .unwrap_or_default();
            Some(format!(
                "{} sau {turns} lượt{result}",
                if error { "Lỗi" } else { "Xong" }
            ))
        }
        _ => None,
    }
}

/// The agent's final answer: the `result` event of Claude stream-json, else all of stdout.
pub fn final_output(stdout: &str, claude_stream: bool) -> String {
    if !claude_stream {
        return stdout.trim().to_string();
    }
    stdout
        .lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find(|e| e.get("type").and_then(Value::as_str) == Some("result"))
        .and_then(|e| {
            e.get("result")
                .and_then(Value::as_str)
                .map(|r| r.trim().to_string())
        })
        .unwrap_or_default()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentOutcome {
    pub code: Option<i32>,
    pub timed_out: bool,
    /// Stopped through the cancel token (cancel or pause).
    pub stopped: bool,
    pub output: String,
}

const MAX_STDOUT: usize = 2_000_000;

fn kill_tree(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    #[cfg(unix)]
    {
        let _ = std::process::Command::new("kill")
            .args(["-s", "KILL", "--", &format!("-{pid}")])
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(windows)]
    {
        let _ = crate::git::no_window(&mut std::process::Command::new("taskkill"))
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

/// Start `program args` in `cwd` and wait for it, calling `on_line` for each readable line.
/// Errors only when it cannot start.
pub async fn run_agent(
    program: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    claude_stream: bool,
    cancel: &CancellationToken,
    mut on_line: impl FnMut(String),
) -> Result<AgentOutcome, String> {
    let shim = cfg!(windows)
        && program
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut cmd = if shim {
        let line = std::iter::once(program.display().to_string())
            .chain(args.iter().cloned())
            .map(|a| quote_for_cmd(&a))
            .collect::<Vec<_>>()
            .join(" ");
        let mut c = Command::new("cmd");
        c.args(["/D", "/S", "/C", &line]);
        c
    } else {
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    cmd.current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Không chạy được \"{}\": {e}", program.display()))?;
    let pid = child.id();
    let (tx, mut rx) = mpsc::unbounded_channel::<(bool, String)>();
    for (is_err, stream) in [
        (
            false,
            child
                .stdout
                .take()
                .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>),
        ),
        (
            true,
            child
                .stderr
                .take()
                .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>),
        ),
    ] {
        if let Some(stream) = stream {
            let tx = tx.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if tx.send((is_err, line)).is_err() {
                        break;
                    }
                }
            });
        }
    }
    drop(tx);

    let mut stdout = String::new();
    let mut handle = |is_err: bool, line: String, stdout: &mut String| {
        if is_err {
            let t = line.trim();
            if !t.is_empty() {
                on_line(format!(
                    "stderr: {}",
                    t.chars().take(300).collect::<String>()
                ));
            }
            return;
        }
        if stdout.len() < MAX_STDOUT {
            stdout.push_str(&line);
            stdout.push('\n');
        }
        let text = if claude_stream {
            summarize_claude_event(&line)
        } else {
            Some(line.trim().to_string()).filter(|t| !t.is_empty())
        };
        if let Some(text) = text {
            on_line(text);
        }
    };

    let deadline = tokio::time::sleep(timeout);
    tokio::pin!(deadline);
    let (mut timed_out, mut stopped, mut open) = (false, false, true);
    let status = loop {
        tokio::select! {
            msg = rx.recv(), if open => match msg {
                Some((e, l)) => handle(e, l, &mut stdout),
                None => open = false,
            },
            status = child.wait(), if !open || timed_out || stopped => {
                // After a kill, a leftover grandchild may still hold the pipes: read what is queued and stop.
                while let Ok((e, l)) = rx.try_recv() { handle(e, l, &mut stdout); }
                break status.ok();
            }
            _ = &mut deadline, if !timed_out && !stopped => { timed_out = true; kill_tree(pid); let _ = child.start_kill(); }
            _ = cancel.cancelled(), if !stopped && !timed_out => { stopped = true; kill_tree(pid); let _ = child.start_kill(); }
        }
    };
    Ok(AgentOutcome {
        code: status.and_then(|s| s.code()),
        timed_out,
        stopped,
        output: final_output(&stdout, claude_stream),
    })
}
