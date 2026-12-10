//! Releases: the Jira versions of a project (one per month, e.g. "Tháng 12/2026") and the issues
//! whose Fix version is one of them. The screen groups the issues by status and joins them with the
//! CR data (GitLab) by epic key to show where their code is.

use std::collections::HashMap;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use super::mapper::{issue_url, map_status_category, non_empty, s};
use super::JiraClient;
use crate::http::RequestError;
use crate::models::StatusCategory;

/// Fields read for the issues of a release.
pub const RELEASE_FIELDS: &[&str] = &["summary", "status", "issuetype", "assignee", "parent"];
/// A release past this many issues is cut (and says so).
pub const RELEASE_MAX_ISSUES: usize = 500;

/// One Jira version of the project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReleaseVersion {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub description: Option<String>,
    pub released: bool,
    pub archived: bool,
    /// Not released and its release date has passed (Jira's flag, or the date when Jira omits it).
    pub overdue: bool,
    /// `YYYY-MM-DD`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_date: Option<String>,
    /// The version's page in Jira.
    pub url: String,
}

/// A Jira user as the release screen needs it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReleaseUser {
    /// accountId on Cloud, name (or key) on Server.
    pub id: String,
    pub name: String,
}

/// An issue whose Fix version is the release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReleaseIssue {
    pub key: String,
    pub summary: String,
    /// "Epic", "Story", ...
    pub issue_type: String,
    /// Workflow status name, e.g. "UAT testing".
    pub status: String,
    pub status_category: StatusCategory,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub assignee: Option<ReleaseUser>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent_key: Option<String>,
    pub url: String,
}

/// The versions of a project, newest release date first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReleaseList {
    /// The project shown.
    pub project: String,
    /// Projects the user can switch to (from the board and their tasks), `project` included.
    pub projects: Vec<String>,
    pub versions: Vec<ReleaseVersion>,
    /// Me on Jira, to mark the issues assigned to me.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub me: Option<ReleaseUser>,
    /// Link to the project's Releases page.
    pub url: String,
}

/// The issues of one release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReleaseIssues {
    pub issues: Vec<ReleaseIssue>,
    /// More than [`RELEASE_MAX_ISSUES`] issues: the list is cut.
    pub truncated: bool,
    /// The JQL used, to open the same list in Jira.
    pub jql: String,
}

fn id_of(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(x) if !x.is_empty() => Some(x.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn date(raw: &Value, key: &str) -> Option<String> {
    let d = s(raw, &[key])?;
    NaiveDate::parse_from_str(d.get(..10)?, "%Y-%m-%d")
        .ok()
        .map(|d| d.format("%Y-%m-%d").to_string())
}

pub fn map_version(
    raw: &Value,
    base_url: &str,
    project: &str,
    today: NaiveDate,
) -> Option<ReleaseVersion> {
    let id = id_of(raw.get("id"))?;
    let name = non_empty(s(raw, &["name"]))?;
    let released = raw
        .get("released")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let release_date = date(raw, "releaseDate");
    let past = release_date
        .as_deref()
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .is_some_and(|d| d < today);
    let flagged = raw.get("overdue").and_then(Value::as_bool).unwrap_or(false);
    Some(ReleaseVersion {
        url: format!(
            "{base_url}/projects/{}/versions/{id}",
            crate::http::encode_component(project)
        ),
        id,
        name,
        description: non_empty(s(raw, &["description"]).map(str::trim)),
        released,
        archived: raw
            .get("archived")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        overdue: !released && (flagged || past),
        release_date,
        start_date: date(raw, "startDate"),
    })
}

pub fn map_user(raw: Option<&Value>) -> Option<ReleaseUser> {
    let u = raw.filter(|u| u.is_object())?;
    let id = ["accountId", "name", "key"]
        .iter()
        .find_map(|k| non_empty(s(u, &[k])))?;
    let name = non_empty(s(u, &["displayName"])).unwrap_or_else(|| id.clone());
    Some(ReleaseUser { id, name })
}

pub fn map_release_issue(raw: &Value, base_url: &str) -> Option<ReleaseIssue> {
    let key = non_empty(s(raw, &["key"]))?;
    let f = raw.get("fields").cloned().unwrap_or(Value::Null);
    Some(ReleaseIssue {
        url: issue_url(base_url, &key),
        summary: s(&f, &["summary"]).unwrap_or("").to_string(),
        issue_type: s(&f, &["issuetype", "name"]).unwrap_or("").to_string(),
        status: s(&f, &["status", "name"]).unwrap_or("").to_string(),
        status_category: map_status_category(s(&f, &["status", "statusCategory", "key"])),
        assignee: map_user(f.get("assignee")),
        parent_key: non_empty(s(&f, &["parent", "key"])),
        key,
    })
}

/// Versions by release date, newest first; versions without a date go last, by name.
pub fn sort_versions(v: &mut [ReleaseVersion]) {
    v.sort_by(|a, b| match (&a.release_date, &b.release_date) {
        (Some(x), Some(y)) => y.cmp(x).then_with(|| b.name.cmp(&a.name)),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => b.name.cmp(&a.name),
    });
}

/// The JQL of a release: by version id, which avoids quoting names with accents and slashes.
pub fn release_jql(project: &str, version_id: &str) -> String {
    format!(
        "project = \"{}\" AND fixVersion = {} ORDER BY issuetype ASC, key ASC",
        project.replace('"', ""),
        version_id
            .chars()
            .filter(char::is_ascii_digit)
            .collect::<String>()
    )
}

/// The project prefix of an issue key ("BB-12" → "BB").
pub fn key_project(key: &str) -> Option<&str> {
    let (p, n) = key.rsplit_once('-')?;
    (!p.is_empty() && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())).then_some(p)
}

/// Projects to offer, best first: the one asked for, the board's, then the prefixes of my tasks by
/// how often they occur.
pub fn candidate_projects(
    asked: Option<&str>,
    board: Option<&str>,
    task_keys: &[String],
) -> Vec<String> {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for k in task_keys {
        if let Some(p) = key_project(k) {
            *counts.entry(p).or_default() += 1;
        }
    }
    let mut by_count: Vec<(&str, usize)> = counts.into_iter().collect();
    by_count.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    let mut out: Vec<String> = Vec::new();
    for p in asked
        .into_iter()
        .chain(board)
        .chain(by_count.into_iter().map(|(p, _)| p))
    {
        let p = p.trim().to_uppercase();
        if !p.is_empty() && !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// Unarchived versions of `project`, newest first.
pub async fn load_versions(
    client: &JiraClient,
    project: &str,
    today: NaiveDate,
    cancel: &CancellationToken,
) -> Result<Vec<ReleaseVersion>, RequestError> {
    let raw = client.project_versions(project, cancel).await?;
    let mut out: Vec<ReleaseVersion> = raw
        .iter()
        .filter_map(|v| map_version(v, client.base_url(), project, today))
        .filter(|v| !v.archived)
        .collect();
    sort_versions(&mut out);
    Ok(out)
}

pub async fn load_release_issues(
    client: &JiraClient,
    project: &str,
    version_id: &str,
    cancel: &CancellationToken,
) -> Result<ReleaseIssues, RequestError> {
    let jql = release_jql(project, version_id);
    let raw = client
        .search_issues(&jql, RELEASE_MAX_ISSUES + 1, RELEASE_FIELDS, cancel)
        .await?;
    let truncated = raw.len() > RELEASE_MAX_ISSUES;
    let issues = raw
        .iter()
        .take(RELEASE_MAX_ISSUES)
        .filter_map(|i| map_release_issue(i, client.base_url()))
        .collect();
    Ok(ReleaseIssues {
        issues,
        truncated,
        jql,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 10).unwrap()
    }

    #[test]
    fn versions_map_and_sort_like_the_bb_release_page() {
        let raw = json!([
            { "id": "10216", "name": "Tháng 09/2026", "description": "Các Epic đã golive trong kỳ tháng 09", "released": true, "archived": false, "releaseDate": "2026-09-28", "startDate": "2026-08-28" },
            { "id": "10238", "name": "Tháng 01/2027", "released": false, "archived": false, "overdue": false, "releaseDate": "2027-01-08", "startDate": "2027-01-08" },
            { "id": "10215", "name": "Tháng 12/2026", "description": "Các Epic golive trong đợt cập nhật ngày 04/12/2026", "released": false, "archived": false, "overdue": true, "releaseDate": "2026-12-04", "startDate": "2026-11-05" },
            { "id": "10179", "name": "Tháng 11/2026", "released": true, "archived": false, "releaseDate": "2026-11-06" },
            { "id": "10001", "name": "Old", "released": true, "archived": true, "releaseDate": "2025-01-01" }
        ]);
        let mut v: Vec<ReleaseVersion> = raw
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|x| map_version(x, "https://x.atlassian.net", "BB", today()))
            .filter(|v| !v.archived)
            .collect();
        sort_versions(&mut v);
        let names: Vec<&str> = v.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "Tháng 01/2027",
                "Tháng 12/2026",
                "Tháng 11/2026",
                "Tháng 09/2026"
            ]
        );
        assert!(v[1].overdue && !v[1].released);
        assert!(!v[0].overdue);
        // Missing overdue on a released version: not overdue; missing description/start stay None.
        assert!(!v[2].overdue);
        assert_eq!(v[2].description, None);
        assert_eq!(v[2].start_date, None);
        assert_eq!(
            v[1].url,
            "https://x.atlassian.net/projects/BB/versions/10215"
        );
    }

    #[test]
    fn an_unreleased_version_past_its_date_is_overdue_even_without_the_flag() {
        let raw = json!({ "id": 7, "name": "Tháng 11/2026", "released": false, "releaseDate": "2026-11-06" });
        let v = map_version(&raw, "", "BB", today()).unwrap();
        assert_eq!(v.id, "7");
        assert!(v.overdue);
    }

    #[test]
    fn issues_map_with_and_without_an_assignee() {
        let raw = json!({
            "id": "30452", "key": "BB-1202",
            "fields": {
                "summary": "[Phê duyệt] Phát triển tính năng cho phần nhập điều kiện phê duyệt",
                "issuetype": { "name": "Epic" },
                "status": { "name": "Developing", "statusCategory": { "key": "indeterminate", "name": "In Progress" } },
                "assignee": { "displayName": "Trần Phong Phú", "accountId": "abc" },
                "parent": null
            }
        });
        let i = map_release_issue(&raw, "https://x.atlassian.net").unwrap();
        assert_eq!(i.status, "Developing");
        assert_eq!(i.status_category, StatusCategory::Inprogress);
        assert_eq!(i.assignee.unwrap().id, "abc");
        assert_eq!(i.parent_key, None);
        assert_eq!(i.url, "https://x.atlassian.net/browse/BB-1202");

        let raw = json!({ "key": "BB-1604", "fields": { "summary": "x", "issuetype": { "name": "Epic" }, "status": { "name": "New", "statusCategory": { "key": "new" } }, "assignee": null } });
        let i = map_release_issue(&raw, "").unwrap();
        assert!(i.assignee.is_none());
        assert_eq!(i.status_category, StatusCategory::Todo);
    }

    #[test]
    fn the_jql_uses_the_version_id() {
        assert_eq!(
            release_jql("BB", "10215"),
            "project = \"BB\" AND fixVersion = 10215 ORDER BY issuetype ASC, key ASC"
        );
        assert_eq!(
            release_jql("BB", "10215 OR 1=1"),
            "project = \"BB\" AND fixVersion = 1021511 ORDER BY issuetype ASC, key ASC"
        );
    }

    #[test]
    fn projects_come_from_the_request_the_board_then_my_tasks() {
        let keys: Vec<String> = ["BB-1", "BB-2", "PAY-3", "bad", "X-y"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(candidate_projects(None, None, &keys), ["BB", "PAY"]);
        assert_eq!(candidate_projects(None, Some("PAY"), &keys), ["PAY", "BB"]);
        assert_eq!(
            candidate_projects(Some("ops"), Some("PAY"), &keys),
            ["OPS", "PAY", "BB"]
        );
        assert!(candidate_projects(None, None, &[]).is_empty());
    }
}
