//! Tauri commands. Each returns `Result<T, UiError>`; the logic lives in `state` and the core.

pub mod board;
pub mod deploy;
pub mod jira;
pub mod local;
pub mod mr;
pub mod release;
pub mod review;
pub mod settings;
pub mod system;

use tg_dock_core::models::{UiError, UiErrorKind};

pub fn ui_error(kind: UiErrorKind, message: impl Into<String>) -> UiError {
    UiError {
        kind,
        message: message.into(),
        status: None,
        retry_after_seconds: None,
    }
}
