//! Load time of the other screens' data (Home, Merge requests, Review, Tasks, Sprint) against a
//! slow GitLab and Jira, on tokio's paused clock: every request "takes" LATENCY, so the time
//! divided by LATENCY is how many requests had to wait for one another.
//! `cargo test -p tg-dock-core --test perf_pages -- --nocapture` prints the numbers.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use chrono::{TimeZone, Utc};
use futures::future::BoxFuture;
use serde_json::{json, Value};
use tg_dock_core::config::JiraDeployment;
use tg_dock_core::gitlab::dashboard::{load_dashboard, LinkOptions};
use tg_dock_core::gitlab::linearb::load_linearb;
use tg_dock_core::gitlab::mr::load_merge_requests;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tg_dock_core::jira::sprint::{load_sprint_report, SprintLoadOptions};
use tg_dock_core::jira::tasks::load_jira_data;
use tg_dock_core::jira::JiraClient;
use tg_dock_core::models::WeekdayId;
use tokio_util::sync::CancellationToken;

const LATENCY: Duration = Duration::from_millis(250);
/// Open MRs per scope (assigned to me, created by me, to review).
const OPEN_MRS: usize = 15;
/// My Jira sub-tasks; each has a story, every 6 stories share an epic.
const MY_TASKS: usize = 100;
const STORIES: usize = 30;
/// Issues I logged work on this sprint.
const WORKLOG_ISSUES: usize = 40;

struct SlowApi {
    calls: AtomicUsize,
}

fn mr(id: usize) -> Value {
    json!({"id": id, "iid": id, "project_id": id % 7, "title": "t", "state": "opened",
           "source_branch": format!("feature/BB-{id}"), "target_branch": "develop", "web_url": "w",
           "updated_at": "2026-12-01T00:00:00Z", "author": {"username": "me"},
           "references": {"full": format!("bb/s{}!{id}", id % 7)}})
}

fn issue(key: &str, parent: Option<String>, level: i32) -> Value {
    json!({"key": key, "id": key, "fields": {"summary": key, "status": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}},
           "issuetype": {"name": "x", "hierarchyLevel": level}, "parent": parent.map(|p| json!({"key": p}))}})
}

fn keys_in(jql: &str) -> Vec<String> {
    jql.split('(')
        .nth(1)
        .and_then(|r| r.split(')').next())
        .map(|r| r.split(',').map(|k| k.trim().to_string()).collect())
        .unwrap_or_default()
}

impl SlowApi {
    fn answer(
        &self,
        path: &str,
        q: &dyn Fn(&str) -> Option<String>,
    ) -> (Value, Vec<(&'static str, String)>) {
        let page: usize = q("page").and_then(|p| p.parse().ok()).unwrap_or(1);
        // GitLab
        if path == "/api/v4/user" {
            return (json!({"username": "me"}), vec![]);
        }
        if path == "/api/v4/merge_requests" {
            let base = match q("scope").as_deref() {
                Some("assigned_to_me") => 1000,
                Some("created_by_me") => 2000,
                _ => 3000,
            };
            return (
                Value::Array((0..OPEN_MRS).map(|i| mr(base + i)).collect()),
                vec![],
            );
        }
        if path.ends_with("/approvals") {
            return (json!({"approved_by": [], "approvals_required": 1}), vec![]);
        }
        if path.ends_with("/discussions") {
            return (json!([]), vec![]);
        }
        if path.contains("/merge_requests/") {
            return (
                json!({"head_pipeline": {"id": 1, "status": "success", "web_url": "w"}}),
                vec![],
            );
        }
        if path.ends_with("/pipelines") {
            return (
                json!([{"id": 7, "status": "success", "web_url": "w"}]),
                vec![],
            );
        }
        if path.ends_with("/merge_requests") {
            // A group's MRs of the last 60 days: 3 pages.
            let list: Vec<Value> = if page <= 3 {
                (0..100).map(|i| mr(page * 10_000 + i)).collect()
            } else {
                vec![]
            };
            let next = if page < 3 {
                (page + 1).to_string()
            } else {
                String::new()
            };
            return (
                Value::Array(list),
                vec![("x-next-page", next), ("x-total-pages", "3".into())],
            );
        }
        if path == "/api/v4/events" {
            let list: Vec<Value> = if page <= 2 {
                (0..100).map(|_| json!({"action_name": "pushed to", "created_at": "2026-12-01T00:00:00Z", "push_data": {"ref": "feature/BB-1"}})).collect()
            } else {
                vec![]
            };
            let next = if page < 2 {
                (page + 1).to_string()
            } else {
                String::new()
            };
            return (
                Value::Array(list),
                vec![("x-next-page", next), ("x-total-pages", "2".into())],
            );
        }
        // Jira
        if path.ends_with("/myself") {
            return (json!({"accountId": "me", "displayName": "Me"}), vec![]);
        }
        if path.ends_with("/sprint") {
            return (
                json!({"isLast": true, "values": [{"id": 9, "name": "S9", "state": "active", "startDate": "2026-12-01T00:00:00Z", "endDate": "2026-12-14T00:00:00Z"}]}),
                vec![],
            );
        }
        if path.ends_with("/worklog") {
            return (
                json!({"total": 1, "worklogs": [{"author": {"accountId": "me"}, "started": "2026-12-02T09:00:00.000+0000", "timeSpentSeconds": 7200}]}),
                vec![],
            );
        }
        if path.ends_with("/search/jql") {
            let jql = q("jql").unwrap_or_default();
            let issues: Vec<Value> = if jql.starts_with("key in") {
                keys_in(&jql)
                    .into_iter()
                    .map(|k| {
                        if let Some(n) = k.strip_prefix("BB-S") {
                            let n: usize = n.parse().unwrap();
                            issue(&k, Some(format!("BB-E{}", n / 6)), 0)
                        } else {
                            issue(&k, None, 1)
                        }
                    })
                    .collect()
            } else if jql.starts_with("parent in") {
                keys_in(&jql)
                    .into_iter()
                    .flat_map(|s| {
                        (0..5).map(move |i| issue(&format!("{s}-{i}"), Some(s.clone()), -1))
                    })
                    .collect()
            } else if jql.starts_with("worklogAuthor") {
                (0..WORKLOG_ISSUES)
                    .map(|i| issue(&format!("BB-{i}"), None, -1))
                    .collect()
            } else if jql.starts_with("sprint") {
                (0..60)
                    .map(|i| issue(&format!("BB-{i}"), None, -1))
                    .collect()
            } else {
                (0..MY_TASKS)
                    .map(|i| issue(&format!("BB-{i}"), Some(format!("BB-S{}", i % STORIES)), -1))
                    .collect()
            };
            return (json!({"issues": issues, "isLast": true}), vec![]);
        }
        (json!({"message": "404 Not Found"}), vec![])
    }
}

impl Transport for SlowApi {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        Box::pin(async move {
            self.calls.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(LATENCY).await;
            let url = url::Url::parse(&request.url).unwrap();
            let path = url.path().to_string();
            let q = |k: &str| {
                url.query_pairs()
                    .find(|(n, _)| n == k)
                    .map(|(_, v)| v.to_string())
            };
            let (body, headers) = self.answer(&path, &q);
            let mut r = HttpResponse::json(200, &body);
            for (k, v) in headers {
                r = r.with_header(k, &v);
            }
            Ok(r)
        })
    }
}

fn api() -> Arc<SlowApi> {
    Arc::new(SlowApi {
        calls: AtomicUsize::new(0),
    })
}

fn gitlab(t: &Arc<SlowApi>) -> GitLabClient {
    GitLabClient::new(
        Http::new(t.clone()).with_timeout(Duration::from_secs(60)),
        "https://gl.test",
        "t",
    )
}

fn jira(t: &Arc<SlowApi>) -> JiraClient {
    JiraClient::new(
        Http::new(t.clone()).with_timeout(Duration::from_secs(60)),
        JiraDeployment::Cloud,
        "https://j.test",
        "e",
        "t",
    )
}

/// Prints the numbers and returns how many LATENCY-long waits the load took.
fn report(what: &str, t: &SlowApi, took: Duration) -> u32 {
    let rounds = (took.as_millis() / LATENCY.as_millis()) as u32;
    println!(
        "{what}: {} requests, {:.2}s at {}ms/request ({rounds} waits in a row)",
        t.calls.load(Ordering::SeqCst),
        took.as_secs_f64(),
        LATENCY.as_millis()
    );
    rounds
}

#[tokio::test(start_paused = true)]
async fn home_with_30_watched_projects() {
    let t = api();
    let options = LinkOptions {
        group_ids: vec!["bb".into()],
        project_ids: (0..30).map(|i| format!("bb/s{i}")).collect(),
        now: Some(Utc.with_ymd_and_hms(2026, 12, 8, 0, 0, 0).unwrap()),
    };
    let start = tokio::time::Instant::now();
    let data = load_dashboard(&gitlab(&t), &options, &CancellationToken::new(), None)
        .await
        .unwrap();
    let rounds = report("home (GitLab)", &t, start.elapsed());
    assert_eq!(data.projects.len(), 30);
    assert_eq!(data.merge_requests.len(), 2 * OPEN_MRS);
    // MR lists, then details and 30 projects' pipelines side by side.
    assert!(rounds <= 5, "home took {rounds} waits");
}

#[tokio::test(start_paused = true)]
async fn merge_requests_and_review() {
    let t = api();
    let start = tokio::time::Instant::now();
    let data = load_merge_requests(&gitlab(&t), &CancellationToken::new(), None)
        .await
        .unwrap();
    let rounds = report("merge requests", &t, start.elapsed());
    assert_eq!(
        data.review.len() + data.assigned.len() + data.created.len(),
        3 * OPEN_MRS
    );
    assert!(rounds <= 8, "merge requests took {rounds} waits");

    let t = api();
    let start = tokio::time::Instant::now();
    load_linearb(&gitlab(&t), "linearb", &CancellationToken::new())
        .await
        .unwrap();
    let rounds = report("review (LinearB)", &t, start.elapsed());
    assert!(rounds <= 5, "review took {rounds} waits");
}

#[tokio::test(start_paused = true)]
async fn tasks_with_100_issues() {
    let t = api();
    let start = tokio::time::Instant::now();
    let data = load_jira_data(
        &jira(&t),
        "assignee = currentUser()",
        100,
        &CancellationToken::new(),
        None,
    )
    .await
    .unwrap();
    let rounds = report("tasks (Jira)", &t, start.elapsed());
    assert_eq!(data.mine.len(), MY_TASKS);
    assert!(data.issues.contains_key("BB-E0"), "epics are loaded");
    assert!(data.issues.contains_key("BB-S0-0"), "siblings are loaded");
    // My issues, stories, epics, siblings: four steps that depend on each other.
    assert!(rounds <= 4, "tasks took {rounds} waits");
}

#[tokio::test(start_paused = true)]
async fn sprint_with_40_logged_issues() {
    let t = api();
    let now = Utc.with_ymd_and_hms(2026, 12, 8, 10, 0, 0).unwrap();
    let start = tokio::time::Instant::now();
    let report_data = load_sprint_report(
        &jira(&t),
        SprintLoadOptions {
            board_id: 1,
            hours_per_day: 8.0,
            work_days: &[
                WeekdayId::Mon,
                WeekdayId::Tue,
                WeekdayId::Wed,
                WeekdayId::Thu,
                WeekdayId::Fri,
            ],
            load_pushes: None,
            now,
            cancel: &CancellationToken::new(),
            log: None,
        },
    )
    .await
    .unwrap();
    let rounds = report("sprint (Jira)", &t, start.elapsed());
    assert!(report_data.is_some());
    assert!(rounds <= 7, "sprint took {rounds} waits");
}
