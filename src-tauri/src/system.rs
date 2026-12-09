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
use tg_dock_core::gitlab::auto::AutoStep;
use tg_dock_core::models::{ReviewRun, SourceId, SourceStatus, TagWatch};
use tg_dock_core::notify::{
    auto_notice, poll_tick, synced_label, tag_notice, tray_entries, tray_summary, tray_tooltip,
    NavTarget, Notice, Notifier, TrayEntry,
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
    /// The last notice shown: desktop notifications carry no click callback, so the screen is
    /// opened when the window next gets focus (clicking a notification activates the app).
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
    let Some(last) = notices.last() else { return };
    if let Some(system) = app.try_state::<SystemState>() {
        *system.pending.lock().expect("pending") = Some((Instant::now(), last.target.clone()));
    }
    for n in &notices {
        if let Err(e) = app
            .notification()
            .builder()
            .title(&n.title)
            .body(&n.body)
            .show()
        {
            log(app, &format!("[system] notification failed: {e}"));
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

fn gitlab_ready(state: &AppState) -> bool {
    !state.config().gitlab.base_url.is_empty() && state.has_token(TokenKind::Gitlab)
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
