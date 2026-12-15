//! Jira REST client for Cloud (API v3, email + API token) and Server/Data Center (API v2, PAT).
//! Translated from `task-pilot/src/sources/jira/jiraClient.ts` (issue detail for Start is
//! dropped); status transitions are the one thing written back.

use std::collections::HashSet;

use base64::Engine;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::config::JiraDeployment;
use crate::http::{build_url, encode_component, Http, RequestError};

use super::mapper::ISSUE_FIELDS;
use super::worklog::WorklogInput;

/// Jira Cloud returns at most 100 issues per page when fields are requested.
const SEARCH_PAGE_SIZE: usize = 100;
const WORKLOG_PAGE_SIZE: usize = 1000;

#[derive(Clone)]
pub struct JiraClient {
    http: Http,
    deployment: JiraDeployment,
    base_url: String,
    email: String,
    token: String,
}

fn items(v: &Value, key: &str) -> Vec<Value> {
    v.get(key)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn number(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

impl JiraClient {
    pub fn new(
        http: Http,
        deployment: JiraDeployment,
        base_url: &str,
        email: &str,
        token: &str,
    ) -> Self {
        JiraClient {
            http,
            deployment,
            base_url: base_url.to_string(),
            email: email.to_string(),
            token: token.trim().to_string(),
        }
    }

    pub fn deployment(&self) -> JiraDeployment {
        self.deployment
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn http(&self) -> &Http {
        &self.http
    }

    fn api_version(&self) -> &'static str {
        match self.deployment {
            JiraDeployment::Cloud => "3",
            JiraDeployment::Server => "2",
        }
    }

    fn auth_header(&self) -> String {
        match self.deployment {
            JiraDeployment::Cloud => {
                let raw = format!("{}:{}", self.email, self.token);
                format!(
                    "Basic {}",
                    base64::engine::general_purpose::STANDARD.encode(raw)
                )
            }
            JiraDeployment::Server => format!("Bearer {}", self.token),
        }
    }

    async fn get(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        let url = build_url(&self.base_url, path, params)?;
        let headers = [("Authorization".to_string(), self.auth_header())];
        Ok(self.http.get_json(&url, &headers, cancel).await?.data)
    }

    /// Search issues with JQL, following pagination until `max` issues or the last page.
    pub async fn search_issues(
        &self,
        jql: &str,
        max: usize,
        fields: &[&str],
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        match self.deployment {
            JiraDeployment::Cloud => self.search_cloud(jql, max, fields, cancel).await,
            JiraDeployment::Server => self.search_server(jql, max, fields, cancel).await,
        }
    }

    pub async fn search(
        &self,
        jql: &str,
        max: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.search_issues(jql, max, ISSUE_FIELDS, cancel).await
    }

    // Cloud: GET /rest/api/3/search/jql with token pagination.
    async fn search_cloud(
        &self,
        jql: &str,
        max: usize,
        fields: &[&str],
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut issues: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut token: Option<String> = None;
        while issues.len() < max {
            let page = self
                .get(
                    "/rest/api/3/search/jql",
                    &[
                        ("jql", Some(jql.to_string())),
                        (
                            "maxResults",
                            Some(SEARCH_PAGE_SIZE.min(max - issues.len()).to_string()),
                        ),
                        ("fields", Some(fields.join(","))),
                        ("nextPageToken", token.clone()),
                    ],
                    cancel,
                )
                .await?;
            let batch = items(&page, "issues");
            let empty = batch.is_empty();
            issues.extend(batch);
            token = page
                .get("nextPageToken")
                .and_then(Value::as_str)
                .map(str::to_string);
            let is_last = page.get("isLast").and_then(Value::as_bool).unwrap_or(false);
            // Stop on isLast, a missing token, an empty page, or a repeated token.
            match &token {
                Some(t) if !is_last && !empty && !seen.contains(t) => {
                    seen.insert(t.clone());
                }
                _ => break,
            }
        }
        issues.truncate(max);
        Ok(issues)
    }

    // Server/Data Center: GET /rest/api/2/search with startAt pagination.
    async fn search_server(
        &self,
        jql: &str,
        max: usize,
        fields: &[&str],
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut issues: Vec<Value> = Vec::new();
        while issues.len() < max {
            let page = self
                .get(
                    "/rest/api/2/search",
                    &[
                        ("jql", Some(jql.to_string())),
                        ("startAt", Some(issues.len().to_string())),
                        (
                            "maxResults",
                            Some(SEARCH_PAGE_SIZE.min(max - issues.len()).to_string()),
                        ),
                        ("fields", Some(fields.join(","))),
                    ],
                    cancel,
                )
                .await?;
            let batch = items(&page, "issues");
            let empty = batch.is_empty();
            issues.extend(batch);
            let total = number(&page, "total").unwrap_or(0.0);
            if empty || issues.len() as f64 >= total {
                break;
            }
        }
        issues.truncate(max);
        Ok(issues)
    }

    pub async fn myself(&self, cancel: &CancellationToken) -> Result<Value, RequestError> {
        self.get(
            &format!("/rest/api/{}/myself", self.api_version()),
            &[],
            cancel,
        )
        .await
    }

    /// All worklogs of an issue (optionally only those started after `started_after_ms`).
    pub async fn issue_worklogs(
        &self,
        key: &str,
        started_after_ms: Option<i64>,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut worklogs: Vec<Value> = Vec::new();
        for _ in 0..20 {
            let page = self
                .get(
                    &format!(
                        "/rest/api/{}/issue/{}/worklog",
                        self.api_version(),
                        encode_component(key)
                    ),
                    &[
                        ("startAt", Some(worklogs.len().to_string())),
                        ("maxResults", Some(WORKLOG_PAGE_SIZE.to_string())),
                        ("startedAfter", started_after_ms.map(|m| m.to_string())),
                    ],
                    cancel,
                )
                .await?;
            let batch = items(&page, "worklogs");
            let empty = batch.is_empty();
            worklogs.extend(batch);
            if empty || worklogs.len() as f64 >= number(&page, "total").unwrap_or(0.0) {
                break;
            }
        }
        Ok(worklogs)
    }

    /// Add a worklog. `started` is Jira's format, e.g. "2026-12-08T09:00:00.000+0700".
    /// Cloud (v3) takes the comment as a document, Server (v2) as plain text. Not retried.
    pub async fn add_worklog(
        &self,
        key: &str,
        started: &str,
        seconds: u32,
        comment: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        let url = build_url(
            &self.base_url,
            &format!(
                "/rest/api/{}/issue/{}/worklog",
                self.api_version(),
                encode_component(key)
            ),
            &[],
        )?;
        let headers = [("Authorization".to_string(), self.auth_header())];
        let mut body = serde_json::json!({ "started": started, "timeSpentSeconds": seconds });
        if let Some(c) = self.worklog_comment(comment) {
            body["comment"] = c;
        }
        Ok(self
            .http
            .post_json(&url, &headers, &body, cancel)
            .await?
            .data)
    }

    /// A worklog comment as this API version takes it: a document on Cloud, plain text on Server.
    fn worklog_comment(&self, comment: Option<&str>) -> Option<Value> {
        let text = comment.map(str::trim).filter(|t| !t.is_empty())?;
        Some(match self.deployment {
            JiraDeployment::Cloud => serde_json::json!({
                "type": "doc",
                "version": 1,
                "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]
            }),
            JiraDeployment::Server => Value::String(text.to_string()),
        })
    }

    /// Status changes the issue's workflow allows from its current status, for this user.
    pub async fn transitions(
        &self,
        key: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let v = self
            .get(
                &format!(
                    "/rest/api/{}/issue/{}/transitions",
                    self.api_version(),
                    encode_component(key)
                ),
                &[],
                cancel,
            )
            .await?;
        Ok(items(&v, "transitions"))
    }

    /// Move the issue through a transition (an id from `transitions`). With `worklog`, the time is
    /// logged by the transition itself, for workflows whose screen asks for "Time Spent".
    /// Not retried.
    pub async fn do_transition(
        &self,
        key: &str,
        transition_id: &str,
        worklog: Option<&WorklogInput>,
        cancel: &CancellationToken,
    ) -> Result<(), RequestError> {
        let url = build_url(
            &self.base_url,
            &format!(
                "/rest/api/{}/issue/{}/transitions",
                self.api_version(),
                encode_component(key)
            ),
            &[],
        )?;
        let headers = [("Authorization".to_string(), self.auth_header())];
        let mut body = serde_json::json!({ "transition": { "id": transition_id } });
        if let Some(w) = worklog {
            let mut add = serde_json::json!({
                "started": w.started,
                "timeSpent": format!("{}m", (w.seconds / 60).max(1)),
            });
            if let Some(c) = self.worklog_comment(w.comment.as_deref()) {
                add["comment"] = c;
            }
            body["update"] = serde_json::json!({ "worklog": [{ "add": add }] });
        }
        self.http.post_json(&url, &headers, &body, cancel).await?;
        Ok(())
    }

    /// Fields the user may edit on the issue, with their names and types (`fields` by id).
    pub async fn edit_meta(
        &self,
        key: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!(
                "/rest/api/{}/issue/{}/editmeta",
                self.api_version(),
                encode_component(key)
            ),
            &[],
            cancel,
        )
        .await
    }

    /// The issue with only `fields` filled in.
    pub async fn issue_fields(
        &self,
        key: &str,
        fields: &[&str],
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!(
                "/rest/api/{}/issue/{}",
                self.api_version(),
                encode_component(key)
            ),
            &[("fields", Some(fields.join(",")))],
            cancel,
        )
        .await
    }

    /// Set fields on the issue (`{"fields": {...}}`). Not retried.
    pub async fn edit_issue(
        &self,
        key: &str,
        fields: &Value,
        cancel: &CancellationToken,
    ) -> Result<(), RequestError> {
        let url = build_url(
            &self.base_url,
            &format!(
                "/rest/api/{}/issue/{}",
                self.api_version(),
                encode_component(key)
            ),
            &[],
        )?;
        let headers = [("Authorization".to_string(), self.auth_header())];
        let body = serde_json::json!({ "fields": fields });
        self.http
            .put_json(&url, &headers, Some(&body), cancel)
            .await?;
        Ok(())
    }

    /// Every version of a project. Cloud pages through `/project/{key}/version` (archived ones
    /// left out); Server returns them all from `/project/{key}/versions`.
    pub async fn project_versions(
        &self,
        project: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let key = encode_component(project);
        match self.deployment {
            JiraDeployment::Server => {
                let v = self
                    .get(&format!("/rest/api/2/project/{key}/versions"), &[], cancel)
                    .await?;
                Ok(v.as_array().cloned().unwrap_or_default())
            }
            JiraDeployment::Cloud => {
                let mut out: Vec<Value> = Vec::new();
                loop {
                    let page = self
                        .get(
                            &format!("/rest/api/3/project/{key}/version"),
                            &[
                                ("orderBy", Some("-releaseDate".into())),
                                ("status", Some("released,unreleased".into())),
                                ("startAt", Some(out.len().to_string())),
                                ("maxResults", Some("100".into())),
                            ],
                            cancel,
                        )
                        .await?;
                    let values = items(&page, "values");
                    let last = page.get("isLast").and_then(Value::as_bool).unwrap_or(true);
                    let n = values.len();
                    out.extend(values);
                    if last || n == 0 || out.len() >= 1000 {
                        return Ok(out);
                    }
                }
            }
        }
    }

    /// Active sprints of a board (Agile API, same on Cloud and Server).
    pub async fn active_sprints(
        &self,
        board_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let page = self
            .get(
                &format!("/rest/agile/1.0/board/{board_id}/sprint"),
                &[("state", Some("active".into()))],
                cancel,
            )
            .await?;
        Ok(items(&page, "values"))
    }

    /// Every sprint of a board (active, closed and future), following pagination (max 1000).
    pub async fn board_sprints(
        &self,
        board_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut out: Vec<Value> = Vec::new();
        loop {
            let page = self
                .get(
                    &format!("/rest/agile/1.0/board/{board_id}/sprint"),
                    &[
                        ("state", Some("active,closed,future".into())),
                        ("startAt", Some(out.len().to_string())),
                        ("maxResults", Some("50".into())),
                    ],
                    cancel,
                )
                .await?;
            let values = items(&page, "values");
            let last = page.get("isLast").and_then(Value::as_bool).unwrap_or(true);
            let n = values.len();
            out.extend(values);
            if last || n == 0 || out.len() >= 1000 {
                return Ok(out);
            }
        }
    }

    pub async fn board(
        &self,
        board_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(&format!("/rest/agile/1.0/board/{board_id}"), &[], cancel)
            .await
    }

    /// Board configuration; `estimation.field` names the field the board estimates with
    /// (story points, or the original time estimate).
    pub async fn board_configuration(
        &self,
        board_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/rest/agile/1.0/board/{board_id}/configuration"),
            &[],
            cancel,
        )
        .await
    }

    /// Boards visible to the user (first 200).
    pub async fn boards(&self, cancel: &CancellationToken) -> Result<Vec<Value>, RequestError> {
        let mut boards: Vec<Value> = Vec::new();
        while boards.len() < 200 {
            let page = self
                .get(
                    "/rest/agile/1.0/board",
                    &[
                        ("startAt", Some(boards.len().to_string())),
                        ("maxResults", Some("50".into())),
                    ],
                    cancel,
                )
                .await?;
            let batch = items(&page, "values");
            let empty = batch.is_empty();
            boards.extend(batch);
            if page.get("isLast").and_then(Value::as_bool) != Some(false) || empty {
                break;
            }
        }
        Ok(boards)
    }
}
