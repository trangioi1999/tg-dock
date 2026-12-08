//! Load time of Deploy and CRs for a big backend (100 services) against a slow GitLab, on
//! tokio's paused clock: each request "takes" LATENCY, so the numbers are exact and repeatable.
//! `cargo test -p tg-dock-core --test perf -- --nocapture` prints them.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures::future::BoxFuture;
use serde_json::{json, Value};
use tg_dock_core::config::DeployComponentConfig;
use tg_dock_core::cr::{load_crs, CrLoadOptions};
use tg_dock_core::gitlab::deploy::load_deploy;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tokio_util::sync::CancellationToken;

const LATENCY: Duration = Duration::from_millis(250);
const SERVICES: usize = 100;

/// Answers like a GitLab with SERVICES projects, each request after LATENCY.
struct SlowGitLab {
    calls: AtomicUsize,
    mr_pages: usize,
}

fn tags(project: &str, page: usize) -> Value {
    let name = project.rsplit('/').next().unwrap();
    // 150 version tags: two pages of 100 when read by "updated".
    let from = (page - 1) * 100;
    Value::Array(
        (from..(from + 100).min(150))
            .map(|i| json!({"name": format!("{name}-v1.{}.0", 150 - i), "commit": {"id": format!("t{i}"), "created_at": "2026-12-01T00:00:00Z"}}))
            .collect(),
    )
}

impl Transport for SlowGitLab {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        Box::pin(async move {
            self.calls.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(LATENCY).await;
            let url = url::Url::parse(&request.url).unwrap();
            let path = url.path().to_string();
            let q = |k: &str| query(&url, k);
            let page: usize = q("page").and_then(|p| p.parse().ok()).unwrap_or(1);
            let project = path
                .split("/projects/")
                .nth(1)
                .and_then(|r| r.split('/').next())
                .map(|p| p.replace("%2F", "/"))
                .unwrap_or_default();
            let (body, headers): (Value, Vec<(&str, String)>) = if path
                .ends_with("/repository/tags")
            {
                let per = q("per_page")
                    .and_then(|p| p.parse().ok())
                    .unwrap_or(100usize);
                let all = tags(&project, page);
                let list: Vec<Value> = all.as_array().unwrap().iter().take(per).cloned().collect();
                let next = if page == 1 && per >= 100 { "2" } else { "" };
                (
                    Value::Array(list),
                    vec![("x-next-page", next.into()), ("x-total-pages", "2".into())],
                )
            } else if path.contains("/repository/branches/") {
                (
                    json!({"name": "develop", "commit": {"id": "b1", "short_id": "b1"}}),
                    vec![],
                )
            } else if path.ends_with("/pipelines") {
                (
                    json!([{"id": 7, "status": "success", "web_url": "w"}]),
                    vec![],
                )
            } else if path.contains("/pipelines/7/jobs") {
                (
                    json!([{"id": 1, "name": "build", "stage": "build", "status": "success"}]),
                    vec![],
                )
            } else if path.ends_with("/repository/compare") {
                (json!({"commits": [{}, {}]}), vec![])
            } else if path.contains("/merge_requests") {
                let total = self.mr_pages;
                let list: Vec<Value> = if page <= total {
                    (0..100)
                        .map(|i| {
                            let id = page * 1000 + i;
                            json!({"id": id, "iid": id, "project_id": i % SERVICES, "title": "t", "state": "merged",
                                   "source_branch": format!("feature/BB-{id}"), "target_branch": format!("cr/BB-{}", i % 40),
                                   "web_url": "w", "updated_at": "2026-12-01T00:00:00Z", "merged_at": "2026-12-01T00:00:00Z",
                                   "author": {"username": "a"}, "references": {"full": format!("bb/s{}!{id}", i % SERVICES)}})
                        })
                        .collect()
                } else {
                    vec![]
                };
                let next = if page < total {
                    (page + 1).to_string()
                } else {
                    String::new()
                };
                (
                    Value::Array(list),
                    vec![("x-next-page", next), ("x-total-pages", total.to_string())],
                )
            } else {
                (json!({"message": "404 Not Found"}), vec![])
            };
            let mut r = HttpResponse::json(200, &body);
            for (k, v) in headers {
                r = r.with_header(k, &v);
            }
            Ok(r)
        })
    }
}

fn client(t: &Arc<SlowGitLab>) -> GitLabClient {
    GitLabClient::new(
        Http::new(t.clone()).with_timeout(Duration::from_secs(60)),
        "https://gl.test",
        "t",
    )
}

#[tokio::test(start_paused = true)]
async fn deploy_for_100_services() {
    let t = Arc::new(SlowGitLab {
        calls: AtomicUsize::new(0),
        mr_pages: 0,
    });
    let components: Vec<DeployComponentConfig> = (0..SERVICES)
        .map(|i| DeployComponentConfig {
            name: format!("s{i}"),
            project: format!("bb/s{i}"),
            tag_prefix: format!("s{i}-v"),
            icon: None,
            color: None,
        })
        .collect();
    let start = tokio::time::Instant::now();
    let data = load_deploy(
        &client(&t),
        &components,
        &["develop".into(), "master".into()],
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    let took = start.elapsed();
    println!(
        "deploy: {SERVICES} services, {} requests, {:.1}s at {}ms/request",
        t.calls.load(Ordering::SeqCst),
        took.as_secs_f64(),
        LATENCY.as_millis()
    );
    assert_eq!(data.components.len(), SERVICES);
    assert!(
        data.components
            .iter()
            .all(|c| c.error.is_none() && c.latest_tag.is_some()),
        "{:?}",
        data.components[0]
    );
    assert_eq!(
        data.components[0].latest_tag.as_deref(),
        Some("s0-v1.150.0")
    );
    // Budget: well under 10 s for 100 services on a slow GitLab.
    assert!(took < Duration::from_secs(10), "deploy took {took:?}");
}

#[tokio::test(start_paused = true)]
async fn crs_for_a_big_group() {
    let t = Arc::new(SlowGitLab {
        calls: AtomicUsize::new(0),
        mr_pages: 5,
    });
    let groups = vec!["bb".to_string()];
    let options = CrLoadOptions {
        group_ids: &groups,
        project_ids: &[],
        jira: None,
        board_id: None,
        jira_base_url: "",
        now: chrono::Utc::now(),
        history_days: 90,
    };
    let start = tokio::time::Instant::now();
    let data = load_crs(&client(&t), &options, &CancellationToken::new())
        .await
        .unwrap();
    let took = start.elapsed();
    println!(
        "crs: 5 pages of MRs, {} requests, {:.2}s at {}ms/request",
        t.calls.load(Ordering::SeqCst),
        took.as_secs_f64(),
        LATENCY.as_millis()
    );
    assert!(!data.items.is_empty());
    assert!(took <= LATENCY * 2, "crs took {took:?}");
}

#[tokio::test(start_paused = true)]
async fn deploy_rows_arrive_in_batches_in_order() {
    use std::sync::Mutex;
    use tg_dock_core::gitlab::deploy::{load_deploy_with_progress, COMPONENT_CONCURRENCY};
    let t = Arc::new(SlowGitLab {
        calls: AtomicUsize::new(0),
        mr_pages: 0,
    });
    let components: Vec<DeployComponentConfig> = (0..20)
        .map(|i| DeployComponentConfig {
            name: format!("s{i}"),
            project: format!("bb/s{i}"),
            tag_prefix: format!("s{i}-v"),
            icon: None,
            color: None,
        })
        .collect();
    let seen = Mutex::new(Vec::new());
    let data = load_deploy_with_progress(
        &client(&t),
        &components,
        &["develop".into()],
        &CancellationToken::new(),
        &|d| {
            seen.lock().unwrap().push(
                d.components
                    .iter()
                    .map(|c| c.name.clone())
                    .collect::<Vec<_>>(),
            )
        },
    )
    .await
    .unwrap();
    let seen = seen.into_inner().unwrap();
    // 20 components, batches of COMPONENT_CONCURRENCY: partial lists only, each a prefix in config order.
    assert_eq!(seen.len(), (20 - 1) / COMPONENT_CONCURRENCY);
    for batch in &seen {
        assert_eq!(batch.len() % COMPONENT_CONCURRENCY, 0);
        assert!(batch.iter().enumerate().all(|(i, n)| *n == format!("s{i}")));
    }
    assert_eq!(data.components.len(), 20);
}
