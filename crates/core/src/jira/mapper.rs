//! Map raw Jira REST responses to models. Translated from `jiraMapper.ts`. Works on
//! `serde_json::Value` so an odd field never fails the whole issue.

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use serde_json::Value;

use crate::http::encode_component;
use crate::models::{IssueLevel, JiraSource, StatusCategory, TaskItem};

pub const ISSUE_FIELDS: &[&str] = &[
    "summary",
    "status",
    "priority",
    "issuetype",
    "updated",
    "assignee",
    "project",
    "parent",
    "duedate",
    "timespent",
    "timeoriginalestimate",
    "timeestimate",
];

/// `v[a][b]...` as a string.
pub(crate) fn s<'a>(v: &'a Value, path: &[&str]) -> Option<&'a str> {
    path.iter().try_fold(v, |v, k| v.get(*k))?.as_str()
}

pub(crate) fn non_empty(v: Option<&str>) -> Option<String> {
    v.filter(|s| !s.is_empty()).map(str::to_string)
}

pub fn map_status_category(key: Option<&str>) -> StatusCategory {
    match key {
        Some("new") => StatusCategory::Todo,
        Some("indeterminate") => StatusCategory::Inprogress,
        Some("done") => StatusCategory::Done,
        _ => StatusCategory::Unknown,
    }
}

/// Cloud reports hierarchyLevel (1 epic, 0 standard, -1 sub-task); Server only the subtask flag and name.
pub fn issue_level(issuetype: Option<&Value>) -> IssueLevel {
    let Some(t) = issuetype.filter(|t| t.is_object()) else {
        return IssueLevel::Standard;
    };
    let level = t.get("hierarchyLevel").and_then(Value::as_f64);
    if t.get("subtask").and_then(Value::as_bool) == Some(true) || level.is_some_and(|l| l < 0.0) {
        return IssueLevel::Subtask;
    }
    let name = t.get("name").and_then(Value::as_str).unwrap_or("");
    if level.unwrap_or(0.0) >= 1.0 || name.eq_ignore_ascii_case("epic") {
        return IssueLevel::Epic;
    }
    IssueLevel::Standard
}

/// Parse a Jira timestamp (offsets like "+0700" included) into UTC.
pub fn parse_jira_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .or_else(|_| DateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S%.f%z"))
        .ok()
        .map(|d| d.with_timezone(&Utc))
}

/// ISO 8601 UTC with milliseconds ("2026-10-28T02:37:00.000Z"), "" when unparsable.
pub fn to_iso_date(value: Option<&str>) -> String {
    value
        .and_then(parse_jira_time)
        .map(|d| d.to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_default()
}

pub fn issue_url(base_url: &str, key: &str) -> String {
    format!("{base_url}/browse/{}", encode_component(key))
}

fn seconds(v: Option<&Value>) -> Option<u64> {
    v.and_then(Value::as_f64)
        .filter(|n| *n >= 0.0)
        .map(|n| n as u64)
}

pub fn map_issue(raw: &Value, base_url: &str) -> TaskItem {
    let key = raw
        .get("key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let empty = Value::Null;
    let f = raw
        .get("fields")
        .filter(|f| f.is_object())
        .unwrap_or(&empty);
    let due = f
        .get("duedate")
        .and_then(Value::as_str)
        .filter(|d| d.len() == 10)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok());
    TaskItem {
        source: JiraSource::Jira,
        title: s(f, &["summary"]).unwrap_or("").to_string(),
        status: s(f, &["status", "name"]).unwrap_or("").to_string(),
        status_category: map_status_category(s(f, &["status", "statusCategory", "key"])),
        priority: non_empty(s(f, &["priority", "name"])),
        issue_type: non_empty(s(f, &["issuetype", "name"])),
        level: issue_level(f.get("issuetype")),
        parent_key: non_empty(s(f, &["parent", "key"])),
        assignee: non_empty(s(f, &["assignee", "displayName"])),
        updated_at: to_iso_date(s(f, &["updated"])),
        due_date: due,
        time_spent_seconds: seconds(f.get("timespent")),
        original_estimate_seconds: seconds(f.get("timeoriginalestimate")),
        remaining_estimate_seconds: seconds(f.get("timeestimate")),
        url: issue_url(base_url, &key),
        key,
    }
}
