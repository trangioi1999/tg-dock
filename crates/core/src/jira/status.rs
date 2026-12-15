//! Changing an issue's status from TG Dock: the transitions its workflow allows, and moving it.
//! Used for stories and epics, whose status nobody moves while logging work on subtasks.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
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

/// A date field of the issue that TG Dock fills when work starts, e.g. "Start date" or "Due date".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JiraDateField {
    /// Jira's field id, e.g. "customfield_10015" or "duedate".
    pub id: String,
    /// Its name on this Jira, e.g. "Start date".
    pub name: String,
    /// What it holds now, "2026-12-15"; `None` when empty.
    pub value: Option<String>,
}

/// The start and end date fields this issue has and the user may edit; `None` when it has none.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct IssueDates {
    pub start: Option<JiraDateField>,
    pub end: Option<JiraDateField>,
}

/// A date to set along with a status change; `value` "2026-12-15", or `None` to clear it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DateInput {
    pub field: String,
    #[serde(default)]
    pub value: Option<String>,
}

/// Why these dates cannot be sent, in the app's language; `None` when they are fine.
pub fn check_dates(dates: &[DateInput]) -> Option<String> {
    for d in dates {
        if d.field.trim().is_empty() {
            return Some("Thiếu trường ngày cần cập nhật.".into());
        }
        if let Some(v) = &d.value {
            if NaiveDate::parse_from_str(v, "%Y-%m-%d").is_err() {
                return Some(format!("Ngày không hợp lệ: {v}"));
            }
        }
    }
    None
}

fn norm(name: &str) -> String {
    name.trim().to_lowercase()
}

/// Rank of a field name as the start date: lower is better, `None` when it is not one.
fn start_rank(name: &str) -> Option<u8> {
    let n = norm(name);
    match n.as_str() {
        "start date" | "ngày bắt đầu" => Some(0),
        "start" | "planned start" | "target start" | "start day" => Some(1),
        _ if n.contains("start") || n.contains("bắt đầu") => Some(2),
        _ => None,
    }
}

/// Rank of a field name as the end date: "End date" before "Due date".
fn end_rank(id: &str, name: &str) -> Option<u8> {
    let n = norm(name);
    match n.as_str() {
        "end date" | "ngày kết thúc" => Some(0),
        "due date" | "hạn" | "ngày hết hạn" => Some(1),
        _ if id == "duedate" => Some(1),
        "end" | "planned end" | "target end" | "end day" => Some(2),
        _ if n.contains("end date") || n.contains("kết thúc") => Some(3),
        _ => None,
    }
}

/// The start and end date fields among an issue's `editmeta`: only plain date fields (not
/// date-time), picked by name. Values are left empty.
pub fn pick_date_fields(editmeta: &Value) -> IssueDates {
    let mut dates: Vec<(String, String)> = editmeta
        .get("fields")
        .and_then(Value::as_object)
        .map(|fields| {
            fields
                .iter()
                .filter(|(_, f)| s(f, &["schema", "type"]) == Some("date"))
                .map(|(id, f)| (id.clone(), s(f, &["name"]).unwrap_or(id).to_string()))
                .collect()
        })
        .unwrap_or_default();
    // Same rank: the lower id wins, so the pick does not depend on map order.
    dates.sort();
    let best = |rank: &dyn Fn(&str, &str) -> Option<u8>, skip: Option<&str>| {
        dates
            .iter()
            .filter(|(id, _)| Some(id.as_str()) != skip)
            .filter_map(|(id, name)| rank(id, name).map(|r| (r, id, name)))
            .min_by_key(|(r, _, _)| *r)
            .map(|(_, id, name)| JiraDateField {
                id: id.clone(),
                name: name.clone(),
                value: None,
            })
    };
    let start = best(&|_, name| start_rank(name), None);
    let end = best(&end_rank, start.as_ref().map(|f| f.id.as_str()));
    IssueDates { start, end }
}

/// The issue's start and end date fields with what they hold now.
pub async fn issue_dates(
    client: &JiraClient,
    key: &str,
    cancel: &CancellationToken,
) -> Result<IssueDates, RequestError> {
    let mut dates = pick_date_fields(&client.edit_meta(key, cancel).await?);
    let ids: Vec<&str> = [&dates.start, &dates.end]
        .into_iter()
        .flatten()
        .map(|f| f.id.as_str())
        .collect();
    if ids.is_empty() {
        return Ok(dates);
    }
    let issue = client.issue_fields(key, &ids, cancel).await?;
    for f in [&mut dates.start, &mut dates.end].into_iter().flatten() {
        f.value = s(&issue, &["fields", &f.id])
            .and_then(|v| v.get(..10))
            .map(str::to_string);
    }
    Ok(dates)
}

/// Move `key` through `transition_id`, after checking the workflow still offers it; `worklog` is
/// logged by the same request. `dates` are set on the issue first, so a workflow that checks them
/// on the way sees them. Returns the status it moved to.
pub async fn transition_issue(
    client: &JiraClient,
    key: &str,
    transition_id: &str,
    worklog: Option<&WorklogInput>,
    dates: &[DateInput],
    cancel: &CancellationToken,
) -> Result<Option<JiraTransition>, RequestError> {
    let offered = list_transitions(client, key, cancel).await?;
    let Some(t) = offered.into_iter().find(|t| t.id == transition_id) else {
        return Ok(None);
    };
    if !dates.is_empty() {
        let fields: serde_json::Map<String, Value> = dates
            .iter()
            .map(|d| {
                (
                    d.field.clone(),
                    d.value.clone().map_or(Value::Null, Value::String),
                )
            })
            .collect();
        client
            .edit_issue(key, &Value::Object(fields), cancel)
            .await?;
    }
    client
        .do_transition(key, transition_id, worklog, cancel)
        .await?;
    Ok(Some(t))
}
