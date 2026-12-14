//! Menu bar / tray, background poll, notifications and launch at login (spec §9).
//!
//! The rules (what is new since the last load, what the tray says) live in
//! `tg_dock_core::notify`; this module only wires them to Tauri.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tg_dock_core::board::{SourceChange, SourceData};
use tg_dock_core::config::GitHost;
use tg_dock_core::gitlab::auto::AutoStep;
use tg_dock_core::models::{ReviewRun, SourceId, SourceStatus, TagWatch};
use tg_dock_core::notify::{
    auto_notice, poll_tick, synced_label, tag_notice, tray_entries, tray_summary, tray_tooltip,
    NavTarget, Notice, NoticeKind, Notifier, TrayEntry,
};
use tg_dock_core::secrets::TokenKind;

use crate::state::AppState;

pub const NAVIGATE_EVENT: &str = "app://navigate";
const TRAY_ID: &str = "main";
/// The poll loop wakes this often; a much longer gap means the machine slept.
const TICK: Duration = Duration::from_secs(30);
/// A notice clicked later than this no longer moves the window to its screen.
const PENDING_FOR: Duration = Duration::from_secs(15 * 60);
/// Flag given to the app when it is started at login.
pub const HIDDEN_ARG: &str = "--hidden";

#[derive(Default)]
pub struct SystemState {
    notifier: Mutex<Notifier>,
    /// The last plain notice shown: those carry no click callback, so the screen is opened when
    /// the window next gets focus (clicking a notification activates the app).
    pending: Mutex<Option<(Instant, NavTarget)>>,
    runs: Mutex<Vec<ReviewRun>>,
    /// Last menu shown, to rebuild it only when something changed.
    menu: Mutex<Option<(Vec<TrayEntry>, String)>>,
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn hide_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    // No Dock icon while only the menu bar item is left.
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

fn navigate<R: Runtime>(app: &AppHandle<R>, target: &NavTarget) {
    show_main(app);
    let _ = app.emit(NAVIGATE_EVENT, target);
}

fn tray_enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<AppState>()
        .is_some_and(|s| s.config().system.tray)
}

/// Closing the window only hides it while the tray is on; focus opens a pending notice.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
            if tray_enabled(app) {
                api.prevent_close();
                hide_main(app);
            }
        }
        WindowEvent::Focused(true) => {
            let target = app.try_state::<SystemState>().and_then(|s| {
                s.pending
                    .lock()
                    .expect("pending")
                    .take()
                    .filter(|(at, _)| at.elapsed() < PENDING_FOR)
            });
            if let Some((_, target)) = target {
                let _ = app.emit(NAVIGATE_EVENT, &target);
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Set-up
// ---------------------------------------------------------------------------

/// Tray, first window state, launch at login and the poll loop. Call after `AppState` and the
/// review runner are managed.
pub fn setup(app: &AppHandle, runs: Vec<ReviewRun>) {
    let state = app.state::<SystemState>();
    {
        let config = app.state::<AppState>().config();
        state
            .notifier
            .lock()
            .expect("notifier")
            .on_runs(&runs, &config.notify);
        *state.runs.lock().expect("runs") = runs;
    }
    if let Err(e) = build_tray(app) {
        log(app, &format!("[system] tray failed: {e}"));
    }
    apply_config(app);

    let hidden = std::env::args().any(|a| a == HIDDEN_ARG) && tray_enabled(app);
    if hidden {
        hide_main(app);
    } else {
        show_main(app);
    }

    let handle = app.clone();
    tauri::async_runtime::spawn(async move { poll_loop(handle).await });
}

/// Settings changed: tray on/off, launch at login.
pub fn apply_config(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let system = state.config().system;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(system.tray);
    }
    // A debug build would register the dev binary at login: only release builds touch it.
    if !cfg!(debug_assertions) {
        use tauri_plugin_autostart::ManagerExt;
        let launcher = app.autolaunch();
        let enabled = launcher.is_enabled().unwrap_or(false);
        let result = match (system.launch_at_login, enabled) {
            (true, false) => launcher.enable(),
            (false, true) => launcher.disable(),
            _ => Ok(()),
        };
        if let Err(e) = result {
            log(app, &format!("[system] launch at login: {e}"));
        }
    }
}

fn log(app: &AppHandle, line: &str) {
    if let Some(state) = app.try_state::<AppState>() {
        (state.log)(line);
    }
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("TG Dock")
        .menu(&build_menu(app, &[], "chưa đồng bộ")?)
        // macOS opens the menu on click; Windows opens the window and keeps the menu on right click.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if !cfg!(target_os = "macos") {
                    show_main(tray.app_handle());
                }
            }
        });
    match tray_icon() {
        Some(icon) => builder = builder.icon_templated(icon),
        None => {
            if let Some(icon) = app.default_window_icon() {
                builder = builder.icon(icon.clone());
            }
        }
    }
    builder.build(app)?;
    Ok(())
}

/// Monochrome mark for the menu bar (macOS template image).
fn tray_icon() -> Option<tauri::image::Image<'static>> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png")).ok()
}

fn build_menu(
    app: &AppHandle,
    entries: &[TrayEntry],
    synced: &str,
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let mut menu = MenuBuilder::new(app).item(
        &MenuItemBuilder::with_id("header", format!("TG Dock · {synced}"))
            .enabled(false)
            .build(app)?,
    );
    if !entries.is_empty() {
        menu = menu.separator();
        for (i, e) in entries.iter().enumerate() {
            let id = e.id.clone().unwrap_or_else(|| format!("info-{i}"));
            menu = menu.item(
                &MenuItemBuilder::with_id(id, &e.label)
                    .enabled(e.id.is_some())
                    .build(app)?,
            );
        }
    }
    menu.separator()
        .item(
            &MenuItemBuilder::with_id("open", "Mở TG Dock")
                .accelerator("CmdOrCtrl+O")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("refresh", "Làm mới")
                .accelerator("CmdOrCtrl+R")
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("settings", "Cài đặt").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("quit", "Thoát TG Dock").build(app)?)
        .build()
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => show_main(app),
        "settings" => navigate(app, &NavTarget::screen("settings")),
        "quit" => app.exit(0),
        "refresh" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { refresh_now(&app).await });
        }
        _ => {
            // "nav:<screen>" or "nav:<screen>:<focus>" (focus may contain ':').
            if let Some(rest) = id.strip_prefix("nav:") {
                let target = match rest.split_once(':') {
                    Some((screen, focus)) => NavTarget::focus(screen, focus),
                    None => NavTarget::screen(rest),
                };
                navigate(app, &target);
            }
        }
    }
}

/// Rebuild the tray menu and tooltip when what they show has changed.
fn refresh_tray(app: &AppHandle) {
    let (Some(state), Some(system), Some(tray)) = (
        app.try_state::<AppState>(),
        app.try_state::<SystemState>(),
        app.tray_by_id(TRAY_ID),
    ) else {
        return;
    };
    let runs = system.runs.lock().expect("runs").clone();
    let summary = tray_summary(
        &state.board.state(),
        &runs,
        chrono::Local::now().date_naive(),
    );
    let entries = tray_entries(&summary);
    let synced = synced_label(summary.synced_at.as_deref(), chrono::Utc::now());
    let next = (entries, synced);
    {
        let mut last = system.menu.lock().expect("menu");
        if last.as_ref() == Some(&next) {
            return;
        }
        *last = Some(next.clone());
    }
    match build_menu(app, &next.0, &next.1) {
        Ok(menu) => {
            let _ = tray.set_menu(Some(menu));
        }
        Err(e) => log(app, &format!("[system] tray menu: {e}")),
    }
    let _ = tray.set_tooltip(Some(tray_tooltip(&summary)));
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

fn notify(app: &AppHandle, notices: Vec<Notice>) {
    show_notices(app, notices);
}

/// Show desktop notifications. On Windows TG Dock's own cards, else a rich toast (icon, buttons, a click that opens the
/// right screen); elsewhere title and body, and the screen opens when the window gets focus.
pub fn show_notices(app: &AppHandle, notices: Vec<Notice>) {
    let Some(last) = notices.last() else { return };
    // Windows: TG Dock's own cards in the corner (see desktop_notify); toasts only as a fallback.
    if crate::desktop_notify::enabled() && crate::desktop_notify::push(app, &notices) {
        return;
    }
    let pending = Some((Instant::now(), last.target.clone()));
    let mut fallback = false;
    for n in &notices {
        #[cfg(windows)]
        {
            match toast::show(app, n) {
                Ok(()) => continue,
                Err(e) => log(
                    app,
                    &format!("[system] rich toast failed, plain one instead: {e}"),
                ),
            }
        }
        fallback = true;
        if let Err(e) = app
            .notification()
            .builder()
            .title(&n.title)
            .body(plain_body(n))
            .show()
        {
            log(app, &format!("[system] notification failed: {e}"));
        }
    }
    // Plain notifications carry no click callback: the window opens the screen on focus.
    if fallback {
        if let Some(system) = app.try_state::<SystemState>() {
            *system.pending.lock().expect("pending") = pending;
        }
    }
}

/// Body and small print in one text, for notifications that have no third line.
fn plain_body(n: &Notice) -> String {
    match &n.meta {
        Some(meta) => format!("{}\n{meta}", n.body),
        None => n.body.clone(),
    }
}

/// A click on a notification (`button`: which of its buttons, `None` for the notification).
pub fn on_notice_click(app: &AppHandle, n: &Notice, button: Option<&str>) {
    if let Some(system) = app.try_state::<SystemState>() {
        system.pending.lock().expect("pending").take();
    }
    if button == Some(toast::WEB) {
        if let Some(url) = &n.url {
            open_external(app, url);
            return;
        }
    }
    match n.kind {
        // The update banner shows on every screen.
        NoticeKind::Update => show_main(app),
        _ => navigate(app, &n.target),
    }
}

fn open_external(app: &AppHandle, url: &str) {
    use tauri_plugin_opener::OpenerExt;
    let allowed = app.try_state::<AppState>().is_some_and(|s| {
        tg_dock_core::url_policy::is_allowed_external_url(url, &s.allowed_url_bases())
    });
    if !allowed {
        log(app, &format!("[system] refused to open {url}"));
        return;
    }
    if let Err(e) = app.opener().open_url(url, None::<&str>) {
        log(app, &format!("[system] could not open {url}: {e}"));
    }
}

/// Windows toasts through WinRT: the notification plugin only sets a title and a body.
mod toast {
    /// Argument of the "open in GitLab" button.
    pub const WEB: &str = "web";

    #[cfg(windows)]
    pub fn show(app: &tauri::AppHandle, n: &super::Notice) -> Result<(), String> {
        use tauri_winrt_notification::{IconCrop, Toast};

        let mut toast = Toast::new(&app_id(app)).title(&n.title).text1(&n.body);
        if let Some(meta) = &n.meta {
            toast = toast.text2(meta);
        }
        if let Some(icon) = icon_file(app, n.kind) {
            toast = toast.icon(&icon, IconCrop::Circular, "");
        }
        toast = toast.add_button(n.kind.action(n.is_summary()), "open");
        if n.url.is_some() {
            toast = toast.add_button("Mở GitLab", WEB);
        }
        let handle = app.clone();
        let notice = n.clone();
        toast = toast.on_activated(move |button| {
            let handle2 = handle.clone();
            let notice = notice.clone();
            // WinRT calls back on its own thread; window work belongs on the main one.
            let _ = handle.run_on_main_thread(move || {
                super::on_notice_click(&handle2, &notice, button.as_deref())
            });
            Ok(())
        });
        toast.show().map_err(|e| e.to_string())
    }

    /// The installed app's id (set on its Start menu shortcut by the installer); a dev build
    /// borrows PowerShell's, as the notification plugin does.
    #[cfg(windows)]
    fn app_id(app: &tauri::AppHandle) -> String {
        use tauri::Manager;
        let exe = tauri::utils::platform::current_exe().ok();
        let dev = exe
            .as_ref()
            .and_then(|e| e.parent())
            .map(|d| d.display().to_string())
            .is_some_and(|d| d.ends_with("target\\debug") || d.ends_with("target\\release"));
        if dev {
            tauri_winrt_notification::Toast::POWERSHELL_APP_ID.to_string()
        } else {
            app.config().identifier.clone()
        }
    }

    /// The kind's icon, written once to the cache folder (toasts load images from a file path).
    #[cfg(windows)]
    fn icon_file(
        app: &tauri::AppHandle,
        kind: tg_dock_core::notify::NoticeKind,
    ) -> Option<std::path::PathBuf> {
        use tauri::Manager;
        let dir = app.path().app_cache_dir().ok()?.join("notify-icons");
        let path = dir.join(format!("{}-v1.png", kind.slug()));
        if !path.exists() {
            std::fs::create_dir_all(&dir).ok()?;
            std::fs::write(&path, super::icons::png(kind)).ok()?;
        }
        Some(path)
    }
}

/// The notification icons (drawn by design/tools/notify-icons.mjs).
#[cfg_attr(not(windows), allow(dead_code))]
mod icons {
    use tg_dock_core::notify::NoticeKind;

    pub fn png(kind: NoticeKind) -> &'static [u8] {
        match kind {
            NoticeKind::Review => include_bytes!("../icons/notify/review.png"),
            NoticeKind::Assigned => include_bytes!("../icons/notify/assigned.png"),
            NoticeKind::Approved => include_bytes!("../icons/notify/approved.png"),
            NoticeKind::Comment => include_bytes!("../icons/notify/comment.png"),
            NoticeKind::Linearb => include_bytes!("../icons/notify/linearb.png"),
            NoticeKind::AgentDone => include_bytes!("../icons/notify/agent-done.png"),
            NoticeKind::AgentFailed => include_bytes!("../icons/notify/agent-failed.png"),
            NoticeKind::PipelineFailed => include_bytes!("../icons/notify/pipeline-failed.png"),
            NoticeKind::PipelineSuccess => include_bytes!("../icons/notify/pipeline-success.png"),
            NoticeKind::PipelineManual => include_bytes!("../icons/notify/pipeline-manual.png"),
            NoticeKind::Update => include_bytes!("../icons/notify/update.png"),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn every_kind_has_a_png() {
            for kind in NoticeKind::ALL {
                assert!(png(kind).starts_with(b"\x89PNG"), "{}", kind.slug());
            }
        }
    }
}

/// A source changed on the board (from `BoardService`'s event callback).
pub fn on_board_event(app: &AppHandle, change: &SourceChange) {
    if change.state.status == SourceStatus::Loading {
        return;
    }
    let (Some(state), Some(system)) = (app.try_state::<AppState>(), app.try_state::<SystemState>())
    else {
        return;
    };
    if change.state.status == SourceStatus::Ready {
        let config = state.config();
        let cfg = config.notify;
        let notices = {
            let mut notifier = system.notifier.lock().expect("notifier");
            match &change.state.data {
                Some(SourceData::Mr(lists)) => {
                    notifier.on_mr(lists, &cfg, &config.review.linearb_bot)
                }
                Some(SourceData::Linearb(data)) => notifier.on_linearb(data, &cfg),
                _ => Vec::new(),
            }
        };
        notify(app, notices);
    }
    refresh_tray(app);
}

/// Runs changed (from the review host). May be called while the runner holds its lock, so it
/// never calls back into the runner.
pub fn on_runs(app: &AppHandle, runs: &[ReviewRun]) {
    let (Some(state), Some(system)) = (app.try_state::<AppState>(), app.try_state::<SystemState>())
    else {
        return;
    };
    let cfg = state.config().notify;
    let notices = system
        .notifier
        .lock()
        .expect("notifier")
        .on_runs(runs, &cfg);
    *system.runs.lock().expect("runs") = runs.to_vec();
    notify(app, notices);
    refresh_tray(app);
}

/// A tag pipeline watch ended.
/// TG Dock started a job of a watched pipeline on its own.
pub fn on_auto_step(app: &AppHandle, watch: &TagWatch, step: &AutoStep, retry_limit: u32) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if let Some(n) = auto_notice(watch, step, retry_limit, &state.config().notify) {
        notify(app, vec![n]);
    }
}

pub fn on_tag_watch(app: &AppHandle, watch: &TagWatch) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if let Some(n) = tag_notice(watch, &state.config().notify) {
        notify(app, vec![n]);
    }
}

// ---------------------------------------------------------------------------
// Background poll
// ---------------------------------------------------------------------------

const POLLED: [SourceId; 2] = [SourceId::Mr, SourceId::Linearb];

/// The git host is set up, so merge requests (or pull requests) can be polled.
fn gitlab_ready(state: &AppState) -> bool {
    let config = state.config();
    match config.git_host {
        GitHost::Gitlab => !config.gitlab.base_url.is_empty() && state.has_token(TokenKind::Gitlab),
        GitHost::Github => !config.github.base_url.is_empty() && state.has_token(TokenKind::Github),
    }
}

/// Refresh MR and LinearB plus whatever the user has open.
async fn refresh_now(app: &AppHandle) {
    let state = app.state::<AppState>();
    let mut sources = state.board.active_sources();
    if gitlab_ready(&state) {
        for s in POLLED {
            if !sources.contains(&s) {
                sources.push(s);
            }
        }
    }
    state.board.refresh(&sources).await;
}

async fn poll_loop(app: AppHandle) {
    // First load a few seconds after start: sets the notification baseline and the tray counts.
    tokio::time::sleep(Duration::from_secs(5)).await;
    {
        let state = app.state::<AppState>();
        if gitlab_ready(&state) {
            state.board.ensure(&POLLED).await;
        }
    }
    let mut last_tick = chrono::Utc::now();
    let mut last_poll = last_tick;
    loop {
        tokio::time::sleep(TICK).await;
        let now = chrono::Utc::now();
        let minutes = app.state::<AppState>().config().system.poll_minutes;
        let tick = poll_tick(last_tick, last_poll, now, TICK, minutes);
        last_tick = now;
        if tick.woke {
            log(&app, "[system] woke up: refreshing");
            last_poll = now;
            refresh_now(&app).await;
        } else if tick.due {
            last_poll = now;
            let state = app.state::<AppState>();
            if gitlab_ready(&state) {
                state.board.refresh(&POLLED).await;
            }
        }
        // Keeps "đồng bộ N phút trước" current.
        refresh_tray(&app);
    }
}
