//! TG Dock's own desktop notifications on Windows: a small borderless, transparent window in the
//! bottom-right corner that draws the cards in the app's style (`ui/src/screens/DesktopNotices`).
//! Windows' own toasts cannot be styled. Elsewhere `system::show_notices` keeps the native ones.
//!
//! Flow: `push` queues the cards and pings the window; the window takes them
//! (`desktop_notices_take`), lays them out and reports its height (`desktop_notices_layout`), which
//! sizes the window to the cards only and shows it without taking focus. A click calls
//! `desktop_notice_act`, which opens the screen like a click on a toast did.
//!
//! The window is a WebView of its own (a renderer process, tens of MB), so it exists only while
//! cards show: `push` creates it, and it is closed a little after the last card goes.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl};
use tg_dock_core::config::GitHost;
use tg_dock_core::notify::{Notice, NoticeKind};
use ts_rs::TS;

use crate::state::AppState;

pub const LABEL: &str = "notify";
/// Tells the notification window that new cards are waiting.
pub const CHANGED_EVENT: &str = "notify://changed";
/// Asks the main window to open its notification list (the "+n more" chip).
pub const OPEN_LIST_EVENT: &str = "app://open-notifications";
/// How long an empty window waits before it is closed, in case a card is on its way.
const CLOSE_AFTER: std::time::Duration = std::time::Duration::from_secs(3);
/// Card width plus room for its shadow, in logical pixels.
const WIDTH: f64 = 384.0;
/// Gap between the window and the edges of the work area (above the taskbar).
const MARGIN: f64 = 4.0;
/// Clicked cards are looked up here; older ones fall off.
const KEEP: usize = 50;

/// One card, as the notification window draws it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DesktopNotice {
    pub id: u32,
    /// `NoticeKind::slug`: picks the icon and its colour.
    pub kind: String,
    /// "Merge requests", "Deploy", "AI agent"…
    pub source: String,
    pub title: String,
    pub body: String,
    pub meta: Option<String>,
    /// The main button: opens the notice in TG Dock.
    pub action: String,
    /// The second button, when the notice has a page on the git host ("Mở GitLab").
    pub web: Option<String>,
    /// When it was shown (RFC 3339).
    pub at: String,
}

#[derive(Default)]
pub struct DesktopNotices {
    next: Mutex<u32>,
    queue: Mutex<Vec<DesktopNotice>>,
    recent: Mutex<Vec<(u32, Notice)>>,
}

/// Whether notices go to TG Dock's own window (Windows) rather than the system's.
pub fn enabled() -> bool {
    cfg!(windows)
}

/// The notification window, created hidden when a card arrives; it shows once it has laid out
/// the cards (`desktop_notices_layout`).
fn window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    if !enabled() {
        return None;
    }
    if let Some(w) = app.get_webview_window(LABEL) {
        return Some(w);
    }
    let built =
        tauri::WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?notify".into()))
            .title("TG Dock notifications")
            .inner_size(WIDTH, 120.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .build();
    match built {
        Ok(w) => Some(w),
        Err(e) => {
            log(
                app,
                &format!("[notify] could not create the notification window: {e}"),
            );
            None
        }
    }
}

/// Words on a card for a notice: where it comes from and the buttons.
pub fn card_of(id: u32, n: &Notice, host: GitHost, at: String) -> DesktopNotice {
    let (git, mrs) = match host {
        GitHost::Gitlab => ("GitLab", "Merge requests"),
        GitHost::Github => ("GitHub", "Pull requests"),
    };
    let source = match n.kind {
        NoticeKind::Review | NoticeKind::Assigned | NoticeKind::Approved | NoticeKind::Comment => {
            mrs
        }
        NoticeKind::Linearb => "LinearB",
        NoticeKind::AgentDone | NoticeKind::AgentFailed => "AI agent",
        NoticeKind::PipelineFailed | NoticeKind::PipelineSuccess | NoticeKind::PipelineManual => {
            "Deploy"
        }
        NoticeKind::Update => "TG Dock",
    };
    DesktopNotice {
        id,
        kind: n.kind.slug().to_string(),
        source: source.to_string(),
        title: n.title.clone(),
        body: n.body.clone(),
        meta: n.meta.clone(),
        action: n.kind.action(n.is_summary()).to_string(),
        web: n.url.as_ref().map(|_| format!("Mở {git}")),
        at,
    }
}

/// Queue cards for the notices and wake the window. Returns false when there is no window, so
/// the caller can fall back to the system's notifications.
pub fn push(app: &AppHandle, notices: &[Notice]) -> bool {
    let Some(state) = app.try_state::<DesktopNotices>() else {
        return false;
    };
    let Some(window) = window(app) else {
        return false;
    };
    let host = app
        .try_state::<AppState>()
        .map(|s| s.config().git_host)
        .unwrap_or_default();
    let at = chrono::Utc::now().to_rfc3339();
    {
        let mut next = state.next.lock().expect("next");
        let mut queue = state.queue.lock().expect("queue");
        let mut recent = state.recent.lock().expect("recent");
        for n in notices {
            *next = next.wrapping_add(1);
            queue.push(card_of(*next, n, host, at.clone()));
            recent.push((*next, n.clone()));
        }
        let extra = recent.len().saturating_sub(KEEP);
        recent.drain(..extra);
    }
    let _ = window.emit_to(LABEL, CHANGED_EVENT, ());
    true
}

/// The cards not yet drawn.
#[tauri::command]
pub fn desktop_notices_take(state: tauri::State<'_, DesktopNotices>) -> Vec<DesktopNotice> {
    std::mem::take(&mut *state.queue.lock().expect("queue"))
}

/// A card's button was clicked (`button`: "web" for the git host page, none for the main one).
#[tauri::command]
pub fn desktop_notice_act(
    app: AppHandle,
    state: tauri::State<'_, DesktopNotices>,
    id: u32,
    button: Option<String>,
) {
    let notice = state
        .recent
        .lock()
        .expect("recent")
        .iter()
        .find(|(i, _)| *i == id)
        .map(|(_, n)| n.clone());
    if let Some(n) = notice {
        crate::system::on_notice_click(&app, &n, button.as_deref());
    }
}

/// The "+n more" chip: open the app's notification list.
#[tauri::command]
pub fn desktop_notices_more(app: AppHandle) {
    crate::system::show_main(&app);
    let _ = app.emit_to("main", OPEN_LIST_EVENT, ());
}

/// The window's content is `height` logical pixels tall: size it to the cards and pin it to the
/// bottom-right corner of the work area, or hide it when there are no cards.
#[tauri::command]
pub fn desktop_notices_layout(app: AppHandle, height: f64) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if height <= 0.0 {
        let _ = window.hide();
        // Free its renderer once nothing more is coming.
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(CLOSE_AFTER).await;
            let idle = app
                .try_state::<DesktopNotices>()
                .is_some_and(|s| s.queue.lock().expect("queue").is_empty());
            if idle && !window.is_visible().unwrap_or(true) {
                let _ = window.destroy();
            }
        });
        return;
    }
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.show();
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (w, h) = (
        (WIDTH * scale).round() as u32,
        (height.min(area.size.height as f64 / scale) * scale).round() as u32,
    );
    let margin = (MARGIN * scale).round() as i32;
    let x = area.position.x + area.size.width as i32 - w as i32 - margin;
    let y = area.position.y + area.size.height as i32 - h as i32 - margin;
    let _ = window.set_size(PhysicalSize::new(w, h));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_always_on_top(true);
    let _ = window.show();
}

fn log(app: &AppHandle, line: &str) {
    if let Some(state) = app.try_state::<AppState>() {
        (state.log)(line);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use tg_dock_core::notify::NavTarget;

    fn notice(kind: NoticeKind, url: Option<&str>) -> Notice {
        Notice {
            kind,
            title: "Phạm Lan cần bạn review".into(),
            body: "BB-140 Đồng bộ tồn kho".into(),
            meta: Some("!491 · bb/payment".into()),
            url: url.map(str::to_string),
            target: NavTarget {
                screen: "mr".into(),
                params: BTreeMap::from([("focus".to_string(), "1:491".to_string())]),
            },
        }
    }

    #[test]
    fn cards_name_the_source_and_the_host_button() {
        let c = card_of(
            1,
            &notice(NoticeKind::Review, Some("https://gl/x")),
            GitHost::Gitlab,
            "t".into(),
        );
        assert_eq!(
            (c.kind.as_str(), c.source.as_str(), c.action.as_str()),
            ("review", "Merge requests", "Review")
        );
        assert_eq!(c.web.as_deref(), Some("Mở GitLab"));
        let c = card_of(
            2,
            &notice(NoticeKind::Comment, Some("https://github.com/x")),
            GitHost::Github,
            "t".into(),
        );
        assert_eq!(
            (c.source.as_str(), c.web.as_deref()),
            ("Pull requests", Some("Mở GitHub"))
        );
        let c = card_of(
            3,
            &notice(NoticeKind::PipelineManual, None),
            GitHost::Gitlab,
            "t".into(),
        );
        assert_eq!((c.source.as_str(), c.web), ("Deploy", None));
        assert_eq!(
            card_of(
                4,
                &notice(NoticeKind::AgentDone, None),
                GitHost::Gitlab,
                "t".into()
            )
            .source,
            "AI agent"
        );
    }
}
