//! Sprint burndown input: every issue of the active sprint with the day it was done and the
//! day it joined. The series itself (remaining per day, ideal line) is drawn by the UI so it
//! can switch between all/mine and issues/hours without a reload.
//!
//! Jira does not say when an issue was moved into a sprint without reading its changelog, so an
//! issue counts from the sprint start unless it was created later.

use chrono::{NaiveDate, TimeZone};
use serde_json::Value;

use crate::models::{BurndownIssue, SprintIssue};

use super::mapper::{issue_url, map_status_category, parse_jira_time, s};
use super::sprint::is_same_user;

/// Fields the sprint issue search must ask for.
pub const BURNDOWN_FIELDS: &[&str] = &[
    "parent",
    "summary",
    "status",
    "issuetype",
    "created",
    "resolutiondate",
    "statuscategorychangedate",
    "assignee",
    "aggregatetimeoriginalestimate",
];

fn local_date<Tz: TimeZone>(v: Option<&str>, tz: &Tz) -> Option<NaiveDate> {
    parse_jira_time(v?).map(|t| t.with_timezone(tz).date_naive())
}

/// The board's story point field: `(field id, display name)` from its configuration, unless the
/// board estimates in time (that is already the hours view) or issue count.
pub fn points_field(config: &Value) -> Option<(String, String)> {
    let field = config.pointer("/estimation/field")?;
    let id = s(field, &["fieldId"]).filter(|id| !id.is_empty())?;
    if matches!(id, "timeoriginalestimate" | "timeestimate" | "issueCount") {
        return None;
    }
    let name = s(field, &["displayName"]).unwrap_or("Story Points");
    Some((id.to_string(), name.to_string()))
}

/// Map raw sprint issues. Sub-tasks are left out (their parent carries them), and so are issues
/// already done before the sprint started. `points` is the story point field id, if any.
pub fn map_burndown<Tz: TimeZone>(
    issues: &[Value],
    start: NaiveDate,
    me: &Value,
    tz: &Tz,
    base_url: &str,
    points: Option<&str>,
) -> Vec<BurndownIssue> {
    issues
        .iter()
        .filter_map(|raw| {
            let key = s(raw, &["key"])?.to_string();
            let f = raw.get("fields")?;
            if f.pointer("/issuetype/subtask").and_then(Value::as_bool) == Some(true) {
                return None;
            }
            let done = s(f, &["status", "statusCategory", "key"]) == Some("done");
            let done_on = done.then(|| {
                local_date(s(f, &["statuscategorychangedate"]), tz)
                    .or_else(|| local_date(s(f, &["resolutiondate"]), tz))
                    // Done, but Jira gave no date: count it as done from the start.
                    .unwrap_or(start)
            });
            if done_on.is_some_and(|d| d < start) {
                return None;
            }
            let added_on = local_date(s(f, &["created"]), tz).filter(|d| *d > start);
            let estimate_hours = f
                .get("aggregatetimeoriginalestimate")
                .and_then(Value::as_f64)
                .filter(|n| *n > 0.0)
                .map(|n| (n / 36.0).round() / 100.0);
            let points = points
                .and_then(|id| f.get(id))
                .and_then(Value::as_f64)
                .filter(|n| *n > 0.0);
            Some(BurndownIssue {
                url: issue_url(base_url, &key),
                points,
                summary: s(f, &["summary"]).unwrap_or("").to_string(),
                status: s(f, &["status", "name"]).unwrap_or("").to_string(),
                done_on,
                added_on,
                estimate_hours,
                mine: is_same_user(f.get("assignee"), me),
                key,
            })
        })
        .collect()
}

/// Every raw sprint issue, sub-tasks included, for lists of the whole sprint.
pub fn map_sprint_issues(issues: &[Value], me: &Value, base_url: &str) -> Vec<SprintIssue> {
    issues
        .iter()
        .filter_map(|raw| {
            let key = s(raw, &["key"])?.to_string();
            let f = raw.get("fields")?;
            Some(SprintIssue {
                url: issue_url(base_url, &key),
                summary: s(f, &["summary"]).unwrap_or("").to_string(),
                issue_type: s(f, &["issuetype", "name"]).unwrap_or("").to_string(),
                subtask: f.pointer("/issuetype/subtask").and_then(Value::as_bool) == Some(true),
                status: s(f, &["status", "name"]).unwrap_or("").to_string(),
                status_category: map_status_category(s(f, &["status", "statusCategory", "key"])),
                assignee: s(f, &["assignee", "displayName"]).map(str::to_string),
                mine: is_same_user(f.get("assignee"), me),
                key,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::StatusCategory;
    use chrono::FixedOffset;
    use serde_json::json;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn maps_done_added_and_mine() {
        let tz = FixedOffset::east_opt(7 * 3600).unwrap();
        let me = json!({"accountId": "me"});
        let issue = |key: &str, cat: &str, extra: Value| {
            let mut f = json!({
                "summary": key, "status": {"name": "S", "statusCategory": {"key": cat}},
                "issuetype": {"subtask": false}, "created": "2026-11-01T10:00:00.000+0700"
            });
            f.as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            json!({"key": key, "fields": f})
        };
        let raw = vec![
            issue(
                "A-1",
                "done",
                json!({"statuscategorychangedate": "2026-12-02T18:30:00.000+0000"}),
            ),
            issue(
                "A-2",
                "indeterminate",
                json!({"assignee": {"accountId": "me"}, "aggregatetimeoriginalestimate": 28800, "cf_sp": 5.0}),
            ),
            issue(
                "A-3",
                "new",
                json!({"created": "2026-12-03T09:00:00.000+0700"}),
            ),
            issue(
                "A-4",
                "done",
                json!({"resolutiondate": "2026-11-20T09:00:00.000+0700"}),
            ),
            issue("A-5", "done", json!({"issuetype": {"subtask": true}})),
            issue("A-6", "done", json!({})),
        ];
        let out = map_burndown(&raw, d("2026-12-01"), &me, &tz, "https://j", Some("cf_sp"));
        let keys: Vec<_> = out.iter().map(|i| i.key.as_str()).collect();
        assert_eq!(keys, ["A-1", "A-2", "A-3", "A-6"]);
        // 18:30 UTC is the next morning in UTC+7.
        assert_eq!(out[0].done_on, Some(d("2026-12-03")));
        assert_eq!(out[0].added_on, None);
        assert!(out[1].mine && out[1].done_on.is_none());
        assert_eq!(out[1].estimate_hours, Some(8.0));
        assert_eq!(out[1].points, Some(5.0));
        assert_eq!(out[0].points, None);
        assert_eq!(out[2].added_on, Some(d("2026-12-03")));
        assert_eq!(out[3].done_on, Some(d("2026-12-01")));
        assert_eq!(out[3].url, "https://j/browse/A-6");
    }

    #[test]
    fn maps_every_sprint_issue() {
        let me = json!({"accountId": "me"});
        let raw = vec![
            json!({"key": "A-1", "fields": {"summary": "Pay", "status": {"name": "Ready for Test", "statusCategory": {"key": "indeterminate"}},
                "issuetype": {"name": "Story", "subtask": false}, "assignee": {"accountId": "me", "displayName": "Giỏi"}}}),
            json!({"key": "A-2", "fields": {"summary": "Sub", "status": {"name": "UAT testing", "statusCategory": {"key": "indeterminate"}},
                "issuetype": {"name": "Sub-task", "subtask": true}, "assignee": {"accountId": "x", "displayName": "An"}}}),
            json!({"key": "A-3", "fields": {"summary": "Nobody", "status": {"name": "To Do", "statusCategory": {"key": "new"}},
                "issuetype": {"name": "Bug", "subtask": false}}}),
        ];
        let out = map_sprint_issues(&raw, &me, "https://j");
        assert_eq!(out.len(), 3);
        assert!(out[0].mine && !out[0].subtask);
        assert_eq!(out[0].status, "Ready for Test");
        assert_eq!(out[0].status_category, StatusCategory::Inprogress);
        assert_eq!(out[0].issue_type, "Story");
        assert!(out[1].subtask && !out[1].mine);
        assert_eq!(out[1].assignee.as_deref(), Some("An"));
        assert!(out[2].assignee.is_none());
        assert_eq!(out[2].status_category, StatusCategory::Todo);
        assert_eq!(out[2].url, "https://j/browse/A-3");
    }

    #[test]
    fn finds_the_story_point_field() {
        let cfg = |id: &str| json!({"estimation": {"type": "field", "field": {"fieldId": id, "displayName": "Story point estimate"}}});
        assert_eq!(
            points_field(&cfg("customfield_10016")),
            Some(("customfield_10016".into(), "Story point estimate".into()))
        );
        assert_eq!(points_field(&cfg("timeoriginalestimate")), None);
        assert_eq!(points_field(&json!({"estimation": {"type": "none"}})), None);
    }
}
