//! Changing an issue's status from TG Dock: the transitions its workflow allows, and moving it.
//! Used for stories and epics, whose status nobody moves while logging work on subtasks.

use serde::Serialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use super::mapper::{map_status_category, s};
use super::worklog::WorklogInput;
use super::JiraClient;
use crate::http::RequestError;
use crate::models::StatusCategory;

/// One status change the issue can make now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JiraTransition {
    pub id: String,
    /// The transition's own name, e.g. "Start progress".
    pub name: String,
    /// The status it leads to, e.g. "In Progress".
    pub to_status: String,
    pub to_category: StatusCategory,
    /// Jira asks for more fields on this transition (a screen): it may need Jira itself.
    pub has_screen: bool,
}

pub fn map_transition(raw: &Value) -> Option<JiraTransition> {
    let id = match raw.get("id")? {
        Value::String(x) => x.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    let name = s(raw, &["name"]).unwrap_or("").to_string();
    let to_status = s(raw, &["to", "name"])
        .map(str::to_string)
        .unwrap_or_else(|| name.clone());
    Some(JiraTransition {
        id,
        name,
        to_status,
        to_category: map_status_category(s(raw, &["to", "statusCategory", "key"])),
        has_screen: raw
            .get("hasScreen")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

pub async fn list_transitions(
    client: &JiraClient,
    key: &str,
    cancel: &CancellationToken,
) -> Result<Vec<JiraTransition>, RequestError> {
    Ok(client
        .transitions(key, cancel)
        .await?
        .iter()
        .filter_map(map_transition)
        .collect())
}

/// Move `key` through `transition_id`, after checking the workflow still offers it; `worklog` is
/// logged by the same request. Returns the status it moved to.
pub async fn transition_issue(
    client: &JiraClient,
    key: &str,
    transition_id: &str,
    worklog: Option<&WorklogInput>,
    cancel: &CancellationToken,
) -> Result<Option<JiraTransition>, RequestError> {
    let offered = list_transitions(client, key, cancel).await?;
    let Some(t) = offered.into_iter().find(|t| t.id == transition_id) else {
        return Ok(None);
    };
    client
        .do_transition(key, transition_id, worklog, cancel)
        .await?;
    Ok(Some(t))
}
