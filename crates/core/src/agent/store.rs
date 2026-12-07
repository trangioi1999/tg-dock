//! Keep review-fix runs on disk so they survive quitting the app or a shutdown: a run that was
//! working comes back "paused" with its worktree (and the changes so far) kept.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::runner::SavedRun;
use crate::models::{RunLogLine, RunStatus};

const VERSION: u32 = 1;
const SAVE_DELAY: Duration = Duration::from_millis(400);

#[derive(Serialize, Deserialize)]
struct RunFile {
    version: u32,
    runs: Vec<SavedRun>,
}

pub fn load(file: &Path) -> Vec<SavedRun> {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str::<RunFile>(&t).ok())
        .filter(|f| f.version == VERSION)
        .map(|f| f.runs)
        .unwrap_or_default()
}

/// Write then rename, so a crash mid-write never leaves half a file.
pub fn write(file: &Path, runs: &[SavedRun]) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("json.tmp");
    let text = serde_json::to_string(&RunFile {
        version: VERSION,
        runs: runs.to_vec(),
    })
    .map_err(std::io::Error::other)?;
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, file)
}

/// A run read back after a restart: working runs become paused (or failed when they cannot be
/// resumed), finished ones are dropped, a missing worktree is reported.
pub fn restore_run(mut saved: SavedRun, now: &str) -> Option<SavedRun> {
    let run = &mut saved.run;
    if matches!(run.status, RunStatus::Done | RunStatus::Cancelled) {
        return None;
    }
    let note = |run: &mut crate::models::ReviewRun, message: &str| {
        run.log.push(RunLogLine {
            at: now.to_string(),
            message: message.to_string(),
        });
    };
    if run
        .worktree_path
        .as_deref()
        .is_some_and(|p| !Path::new(p).exists())
    {
        run.status = RunStatus::Failed;
        run.worktree_path = None;
        run.error = Some("Worktree không còn trên máy này; hãy bắt đầu lại.".into());
        return Some(saved);
    }
    match run.status {
        RunStatus::Pushing => {
            run.status = RunStatus::Failed;
            run.error = Some("App bị tắt giữa lúc commit/push. Kiểm tra nhánh trên GitLab, rồi chạy lại hoặc đóng phiên này.".into());
        }
        RunStatus::Preparing | RunStatus::Coding if run.worktree_path.is_none() => {
            run.status = RunStatus::Failed;
            run.error = Some("App bị tắt trước khi tạo xong worktree; hãy bắt đầu lại.".into());
        }
        RunStatus::Preparing | RunStatus::Coding => {
            run.status = RunStatus::Paused;
            note(run, "Tạm dừng vì app bị tắt. Bấm “Tiếp tục” để làm tiếp.");
        }
        _ => {}
    }
    Some(saved)
}

/// Saves at most every 400 ms (the log changes often); `flush` writes now (on quit).
#[derive(Clone)]
pub struct RunStore {
    file: PathBuf,
    latest: Arc<Mutex<(Option<Vec<SavedRun>>, bool)>>,
}

impl RunStore {
    pub fn new(file: PathBuf) -> Self {
        RunStore {
            file,
            latest: Arc::new(Mutex::new((None, false))),
        }
    }

    pub fn file(&self) -> &Path {
        &self.file
    }

    /// Keep `runs` to be written soon (needs a tokio runtime).
    pub fn save(&self, runs: &[SavedRun]) {
        let mut state = self.latest.lock().expect("run store");
        state.0 = Some(runs.to_vec());
        if state.1 {
            return;
        }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            // No runtime (app start-up): write now.
            drop(state);
            self.flush();
            return;
        };
        state.1 = true;
        let this = self.clone();
        runtime.spawn(async move {
            tokio::time::sleep(SAVE_DELAY).await;
            this.flush();
        });
    }

    pub fn flush(&self) {
        let runs = {
            let mut state = self.latest.lock().expect("run store");
            state.1 = false;
            state.0.take()
        };
        if let Some(runs) = runs {
            let _ = write(&self.file, &runs);
        }
    }
}
