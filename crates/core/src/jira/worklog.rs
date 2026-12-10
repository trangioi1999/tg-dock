//! Logging time on an issue from TG Dock.

use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use super::JiraClient;
use crate::http::RequestError;

/// Most a single worklog may hold: one day.
pub const MAX_WORKLOG_SECONDS: u32 = 24 * 3600;

// Jira's worklog time: "2026-12-08T09:00:00.000+0700".
static STARTED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$").expect("valid regex")
});

/// Time to log along with a status change, for workflows that ask for it on the way to Done.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorklogInput {
    /// Jira's format, e.g. "2026-12-08T09:00:00.000+0700".
    pub started: String,
    pub seconds: u32,
    #[serde(default)]
    pub comment: Option<String>,
}

/// Why a worklog cannot be sent, in the app's language; `None` when it is fine.
pub fn check_worklog(started: &str, seconds: u32) -> Option<String> {
    if !STARTED.is_match(started) {
        return Some(format!("Thời điểm bắt đầu không hợp lệ: {started}"));
    }
    if !(60..=MAX_WORKLOG_SECONDS).contains(&seconds) {
        return Some("Thời gian log phải từ 1 phút đến 24 giờ.".into());
    }
    None
}

/// Log `seconds` on `key`; checks the input first (`Err(Ok(message))` when it is invalid).
pub async fn log_work(
    client: &JiraClient,
    key: &str,
    started: &str,
    seconds: u32,
    comment: Option<&str>,
    cancel: &CancellationToken,
) -> Result<(), Result<String, RequestError>> {
    if let Some(msg) = check_worklog(started, seconds) {
        return Err(Ok(msg));
    }
    client
        .add_worklog(key, started, seconds, comment, cancel)
        .await
        .map_err(Err)?;
    Ok(())
}
