//! tg-dock desktop app: Tauri shell around `tg-dock-core`.

pub mod commands;
pub mod desktop_notify;
pub mod review;
pub mod secrets;
pub mod state;
pub mod system;
pub mod updater;

use std::sync::Arc;

use tauri::{Emitter, Manager};
use tg_dock_core::board::BoardEvent;
use tg_dock_core::http::ReqwestTransport;

use crate::state::{AppPaths, AppState};

/// Event carrying one source's new state (`SourceChange`).
pub const BOARD_EVENT: &str = "board://state";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be first: a second launch only brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            system::show_main(app)
        }))
        // Visibility is not restored: the window starts hidden when launched at login.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![system::HIDDEN_ARG]),
        ))
        .on_window_event(system::on_window_event)
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let log_dir = app.path().app_log_dir()?;
            let paths = AppPaths {
                config_file: config_dir.join("config.json"),
                log_file: log_dir.join("tg-dock.log"),
            };
            let handle = app.handle().clone();
            let on_event = Arc::new(move |event: BoardEvent| {
                if let BoardEvent::Source(change) = event {
                    let _ = handle.emit(BOARD_EVENT, &*change);
                    system::on_board_event(&handle, &change);
                }
            });
            let state = AppState::new(
                paths,
                Arc::new(secrets::KeyringTokens::default()),
                Arc::new(ReqwestTransport::new()),
                on_event,
            );
            (state.log)(&format!("[app] tg-dock {} started", tg_dock_core::VERSION));
            app.manage(state);
            app.manage(system::SystemState::default());
            app.manage(desktop_notify::DesktopNotices::default());
            app.manage(updater::UpdaterState::default());
            let runner = review::setup(app.handle(), app.path().app_data_dir()?);
            let runs = runner.list();
            app.manage(runner);
            desktop_notify::create_window(app.handle());
            system::setup(app.handle(), runs);
            updater::setup(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::board::board_get,
            commands::board::board_ensure,
            commands::board::board_refresh,
            commands::settings::settings_get,
            commands::settings::settings_patch,
            commands::settings::token_set,
            commands::settings::token_clear,
            commands::settings::connection_test,
            commands::settings::jira_boards,
            commands::settings::gitlab_projects,
            commands::settings::gitlab_check_sources,
            commands::settings::deploy_detect_prefixes,
            commands::jira::jira_transitions,
            commands::jira::jira_transition,
            commands::jira::jira_issue_dates,
            commands::jira::jira_log_work,
            commands::settings::config_import_file,
            commands::settings::config_export_file,
            commands::mr::mr_detail,
            commands::mr::mr_search,
            commands::release::jira_releases,
            commands::release::jira_release_issues,
            commands::mr::mr_approve,
            commands::mr::mr_unapprove,
            commands::mr::mr_merge,
            commands::mr::mr_reply,
            commands::mr::mr_comment,
            commands::mr::mr_resolve,
            commands::mr::mr_open_in_ide,
            commands::deploy::deploy_plan_tag,
            commands::deploy::deploy_create_tag,
            commands::deploy::deploy_plan_batch,
            commands::deploy::deploy_create_batch,
            commands::deploy::deploy_plan_job,
            commands::deploy::deploy_run_job,
            commands::deploy::deploy_tags,
            commands::deploy::deploy_env_tags,
            commands::deploy::deploy_tag_stages,
            commands::deploy::deploy_tag_branches,
            commands::deploy::deploy_plan_redeploy,
            commands::deploy::deploy_presets_save,
            commands::review::review_runs,
            commands::review::review_start,
            commands::review::review_approve,
            commands::review::review_redo,
            commands::review::review_pause,
            commands::review::review_resume,
            commands::review::review_cancel,
            commands::review::review_dismiss,
            commands::local::pick_folder,
            commands::local::repos_scan,
            commands::local::repos_status,
            commands::local::repos_set,
            commands::local::agent_detect,
            commands::local::worktrees_usage,
            commands::local::worktrees_clean,
            commands::system::app_info,
            commands::system::open_url,
            commands::system::update_status,
            commands::system::update_check,
            commands::system::update_install,
            desktop_notify::desktop_notices_take,
            desktop_notify::desktop_notice_act,
            desktop_notify::desktop_notices_more,
            desktop_notify::desktop_notices_layout,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tg-dock")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                if let Some(runner) = app.try_state::<review::Runner>() {
                    review::shutdown(&runner);
                }
            }
            // macOS: clicking the Dock icon while the window is hidden.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => system::show_main(app),
            _ => {}
        });
}
