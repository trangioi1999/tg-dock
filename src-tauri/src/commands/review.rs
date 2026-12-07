//! Review LinearB "AI sửa" runs. Progress arrives on `runs://update`.

use tauri::State;
use tg_dock_core::agent::runner::StartFix;
use tg_dock_core::models::{ReviewRun, SourceId, UiError, UiErrorKind};

use super::ui_error;
use crate::review::Runner;

fn err(message: String) -> UiError {
    ui_error(UiErrorKind::Conflict, message)
}

#[tauri::command]
pub fn review_runs(runner: State<'_, Runner>) -> Vec<ReviewRun> {
    runner.list()
}

#[tauri::command]
pub fn review_start(runner: State<'_, Runner>, req: StartFix) -> Result<ReviewRun, UiError> {
    runner.start(req).map_err(err)
}

/// Push the reviewed diff; the app's push dialog (message, reply & resolve, squash) is the confirmation.
#[tauri::command]
pub async fn review_approve(
    state: State<'_, crate::state::AppState>,
    runner: State<'_, Runner>,
    run_id: String,
    reply_and_resolve: bool,
    squash: bool,
    message: Option<String>,
) -> Result<bool, UiError> {
    let runner = runner.inner().clone();
    let pushed = runner
        .approve(&run_id, reply_and_resolve, squash, message)
        .await
        .map_err(err)?;
    if pushed {
        // The push and the resolved threads change the MR and LinearB lists.
        let board = state.board.clone();
        tauri::async_runtime::spawn(async move {
            board.refresh(&[SourceId::Mr, SourceId::Linearb]).await
        });
    }
    Ok(pushed)
}

#[tauri::command]
pub fn review_redo(
    runner: State<'_, Runner>,
    run_id: String,
    extra: String,
) -> Result<(), UiError> {
    runner.redo(&run_id, extra).map_err(err)
}

#[tauri::command]
pub fn review_pause(runner: State<'_, Runner>, run_id: String) -> Result<(), UiError> {
    runner.pause(&run_id).map_err(err)
}

#[tauri::command]
pub fn review_resume(runner: State<'_, Runner>, run_id: String) -> Result<(), UiError> {
    runner.resume(&run_id).map_err(err)
}

#[tauri::command]
pub async fn review_cancel(runner: State<'_, Runner>, run_id: String) -> Result<(), UiError> {
    let runner = runner.inner().clone();
    runner.cancel(&run_id).await.map_err(err)
}

#[tauri::command]
pub async fn review_dismiss(runner: State<'_, Runner>, run_id: String) -> Result<(), UiError> {
    let runner = runner.inner().clone();
    runner.dismiss(&run_id).await;
    Ok(())
}
