use tauri::State;
use tg_dock_core::board::BoardState;
use tg_dock_core::models::{SourceId, UiError};

use crate::state::AppState;

#[tauri::command]
pub fn board_get(state: State<'_, AppState>) -> BoardState {
    state.board.state()
}

/// Load the sources whose cache is empty or stale; progress arrives as `board://state` events.
#[tauri::command]
pub async fn board_ensure(
    state: State<'_, AppState>,
    sources: Vec<SourceId>,
) -> Result<BoardState, UiError> {
    state.board.ensure(&sources).await;
    Ok(state.board.state())
}

#[tauri::command]
pub async fn board_refresh(
    state: State<'_, AppState>,
    sources: Vec<SourceId>,
) -> Result<BoardState, UiError> {
    state.board.refresh(&sources).await;
    Ok(state.board.state())
}
