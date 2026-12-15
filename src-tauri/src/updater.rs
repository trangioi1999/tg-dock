//! New versions of TG Dock (spec §12): looks for `latest.json` on the GitHub release, then
//! downloads, checks the signature and installs the update when the user asks.
//!
//! The check runs a little after start and every few hours while `system.autoUpdate` is on, and
//! whenever the user presses "Check now". Nothing is downloaded until the user chooses to update.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tg_dock_core::notify::{NavTarget, Notice, NoticeKind};
use ts_rs::TS;

use crate::state::AppState;

/// Event carrying the new `UpdateStatus`.
pub const UPDATE_EVENT: &str = "update://state";
/// First automatic check, once the window and the first loads are done.
const FIRST_CHECK: Duration = Duration::from_secs(20);
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const TICK: Duration = Duration::from_secs(10 * 60);
const TIMEOUT: Duration = Duration::from_secs(30);
/// Auto update is switched off for now: no check runs and the UI hides the banner and the
/// Settings line. Set to `true` (and undo the `UPDATER_ON` lines in the UI) to bring it back.
pub const UPDATER_ON: bool = false;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum UpdatePhase {
    /// Not checked yet.
    #[default]
    Idle,
    Checking,
    UpToDate,
    /// A newer version waits for the user.
    Available,
    Downloading,
    /// Downloaded and checked; the installer runs and the app restarts.
    Installing,
    /// The last check or install failed (`error` says why).
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateRelease {
    pub version: String,
    /// Release notes (Markdown) from the release.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub notes: Option<String>,
    /// ISO 8601.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateStatus {
    /// False in a build without an update key (a local build): nothing is checked.
    pub enabled: bool,
    pub phase: UpdatePhase,
    pub current: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub available: Option<UpdateRelease>,
    /// Bytes downloaded so far, and the size when the server sent it.
    #[ts(type = "number")]
    pub downloaded: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    /// ISO 8601: the last check that reached the server.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub checked_at: Option<String>,
}

#[derive(Default)]
pub struct UpdaterState {
    status: Mutex<UpdateStatus>,
    update: Mutex<Option<Update>>,
    /// The version a desktop notification was already shown for.
    announced: Mutex<Option<String>>,
}

/// The public key comes from `tauri.conf.json`; an empty one means this build cannot update.
fn has_pubkey(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

fn log(app: &AppHandle, line: &str) {
    if let Some(state) = app.try_state::<AppState>() {
        (state.log)(line);
    }
}

fn set(app: &AppHandle, f: impl FnOnce(&mut UpdateStatus)) -> UpdateStatus {
    let state = app.state::<UpdaterState>();
    let next = {
        let mut status = state.status.lock().expect("update status");
        f(&mut status);
        status.clone()
    };
    let _ = app.emit(UPDATE_EVENT, &next);
    next
}

pub fn status(app: &AppHandle) -> UpdateStatus {
    app.state::<UpdaterState>()
        .status
        .lock()
        .expect("update status")
        .clone()
}

pub fn setup(app: &AppHandle) {
    let enabled = UPDATER_ON && has_pubkey(app);
    {
        let state = app.state::<UpdaterState>();
        let mut status = state.status.lock().expect("update status");
        status.enabled = enabled;
        status.current = tg_dock_core::VERSION.to_string();
    }
    if !enabled {
        log(
            app,
            if UPDATER_ON {
                "[update] no update key in this build: updates are off"
            } else {
                "[update] auto update is switched off"
            },
        );
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move { check_loop(handle).await });
}

fn auto_update_on(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .is_some_and(|s| s.config().system.auto_update)
}

async fn check_loop(app: AppHandle) {
    tokio::time::sleep(FIRST_CHECK).await;
    let mut last: Option<Instant> = None;
    loop {
        if auto_update_on(&app) && last.is_none_or(|t| t.elapsed() >= EVERY) {
            last = Some(Instant::now());
            check(&app, false).await;
        }
        tokio::time::sleep(TICK).await;
    }
}

/// Ask the server. `manual`: the user pressed "Check now" (an automatic check stays quiet on
/// errors and shows a desktop notification once per new version).
pub async fn check(app: &AppHandle, manual: bool) -> UpdateStatus {
    let before = status(app);
    if !before.enabled
        || matches!(
            before.phase,
            UpdatePhase::Downloading | UpdatePhase::Installing
        )
    {
        return before;
    }
    set(app, |s| {
        s.phase = UpdatePhase::Checking;
        s.error = None;
    });
    let found = match updater(app) {
        Ok(u) => u.check().await.map_err(|e| e.to_string()),
        Err(e) => Err(e),
    };
    let now = chrono::Utc::now().to_rfc3339();
    match found {
        Ok(Some(update)) => {
            let release = UpdateRelease {
                version: update.version.clone(),
                notes: update.body.clone().filter(|b| !b.trim().is_empty()),
                date: update.raw_json["pub_date"].as_str().map(str::to_string),
            };
            log(app, &format!("[update] {} is available", release.version));
            *app.state::<UpdaterState>().update.lock().expect("update") = Some(update);
            let status = set(app, |s| {
                s.phase = UpdatePhase::Available;
                s.available = Some(release.clone());
                s.checked_at = Some(now);
            });
            if !manual {
                announce(app, &release);
            }
            status
        }
        Ok(None) => {
            *app.state::<UpdaterState>().update.lock().expect("update") = None;
            set(app, |s| {
                s.phase = UpdatePhase::UpToDate;
                s.available = None;
                s.checked_at = Some(now);
            })
        }
        Err(e) => {
            log(app, &format!("[update] check failed: {e}"));
            set(app, |s| {
                // A quiet check that failed keeps what the last good one found.
                if manual || s.available.is_none() {
                    s.phase = UpdatePhase::Error;
                    s.error = Some(friendly(&e));
                } else {
                    s.phase = UpdatePhase::Available;
                }
            })
        }
    }
}

fn friendly(e: &str) -> String {
    let lower = e.to_lowercase();
    if lower.contains("signature") {
        "The update file failed its signature check and was not installed.".into()
    } else if lower.contains("timed out")
        || lower.contains("dns")
        || lower.contains("connect")
        || lower.contains("network")
    {
        "Could not reach GitHub. Check the connection and try again.".into()
    } else {
        format!("Could not check for updates: {e}")
    }
}

fn updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    let handle = app.clone();
    app.updater_builder()
        .timeout(TIMEOUT)
        // Windows: the installer is started and the process ends right away.
        .on_before_exit(move || before_restart(&handle))
        .build()
        .map_err(|e| e.to_string())
}

/// Save what must survive the restart (the review runs), as on a normal exit.
fn before_restart(app: &AppHandle) {
    log(app, "[update] restarting into the new version");
    if let Some(runner) = app.try_state::<crate::review::Runner>() {
        crate::review::shutdown(&runner);
    }
}

/// One desktop notification per new version, so a hidden window still hears about it.
fn announce(app: &AppHandle, release: &UpdateRelease) {
    let state = app.state::<UpdaterState>();
    {
        let mut announced = state.announced.lock().expect("announced");
        if announced.as_deref() == Some(release.version.as_str()) {
            return;
        }
        *announced = Some(release.version.clone());
    }
    crate::system::show_notices(app, vec![update_notice(release)]);
}

fn update_notice(release: &UpdateRelease) -> Notice {
    let summary = release
        .notes
        .as_deref()
        .and_then(first_note)
        .unwrap_or_else(|| "Bấm để xem có gì mới và cập nhật.".into());
    Notice {
        kind: NoticeKind::Update,
        title: format!("TG Dock {} đã sẵn sàng", release.version),
        body: summary,
        meta: Some(format!("Bạn đang dùng {}", tg_dock_core::VERSION)),
        url: None,
        target: NavTarget::screen("settings"),
    }
}

/// The first line of the notes that says something, past the headings ("- Thêm tab…" → "Thêm tab…").
fn first_note(notes: &str) -> Option<String> {
    notes
        .lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#'))
        .map(|l| l.trim_start_matches(['-', '*', ' ']).trim())
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

/// Download the update found by the last check, verify it, install it and restart.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    {
        let s = status(app);
        if matches!(s.phase, UpdatePhase::Downloading | UpdatePhase::Installing) {
            return Ok(());
        }
    }
    let pending = app
        .state::<UpdaterState>()
        .update
        .lock()
        .expect("update")
        .clone();
    let update = match pending {
        Some(u) => u,
        None => {
            check(app, true).await;
            app.state::<UpdaterState>()
                .update
                .lock()
                .expect("update")
                .clone()
                .ok_or("TG Dock is already up to date.")?
        }
    };
    set(app, |s| {
        s.phase = UpdatePhase::Downloading;
        s.downloaded = 0;
        s.total = None;
        s.error = None;
    });
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let progress_app = app.clone();
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if last_emit.elapsed() >= Duration::from_millis(150) {
                    last_emit = Instant::now();
                    let d = downloaded;
                    set(&progress_app, |s| {
                        s.downloaded = d;
                        s.total = total;
                    });
                }
            },
            || {},
        )
        .await;
    let bytes = match bytes {
        Ok(b) => b,
        Err(e) => return Err(fail(app, &e.to_string())),
    };
    let size = bytes.len() as u64;
    set(app, |s| {
        s.phase = UpdatePhase::Installing;
        s.downloaded = size;
    });
    log(app, &format!("[update] installing {}", update.version));
    // Windows ends the process inside `install` (after `before_restart`).
    if let Err(e) = update.install(&bytes) {
        return Err(fail(app, &e.to_string()));
    }
    before_restart(app);
    app.restart();
}

fn fail(app: &AppHandle, e: &str) -> String {
    log(app, &format!("[update] install failed: {e}"));
    let message = if e.to_lowercase().contains("signature") {
        friendly(e)
    } else {
        format!("The update could not be installed: {e}")
    };
    let m = message.clone();
    set(app, |s| {
        s.phase = UpdatePhase::Error;
        s.error = Some(m);
    });
    message
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_note_skips_headings_and_bullets() {
        assert_eq!(
            first_note("## 1.3.0\n\n- Thêm tab Ready for test\n- Sửa lỗi"),
            Some("Thêm tab Ready for test".into())
        );
        assert_eq!(
            first_note("\n  - Thêm tab Ready for test"),
            Some("Thêm tab Ready for test".into())
        );
        assert_eq!(first_note("  \n"), None);
    }

    #[test]
    fn errors_read_as_sentences() {
        assert!(friendly("error sending request: dns error").starts_with("Could not reach"));
        assert!(friendly("InvalidSignature").contains("signature"));
    }
}
