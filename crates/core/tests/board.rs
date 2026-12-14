use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, TimeZone, Utc};
use serde_json::{json, Map, Value};
use tg_dock_core::board::*;
use tg_dock_core::config::Config;
use tg_dock_core::http::*;
use tg_dock_core::models::*;

fn jira_page() -> Value {
    json!({"issues": [{"key": "PROJ-1", "fields": {"summary": "One", "status": {"name": "To Do", "statusCategory": {"key": "new"}}}}], "isLast": true})
}

struct Setup {
    service: BoardService,
    transport: Arc<FakeTransport>,
    now: Arc<Mutex<DateTime<Utc>>>,
    events: Arc<Mutex<Vec<String>>>,
}

impl Setup {
    /// Main JQL searches only (loading also fetches sibling sub-tasks).
    fn jira_calls(&self) -> usize {
        self.transport
            .call_urls()
            .iter()
            .filter(|u| u.host_str() == Some("acme.atlassian.net"))
            .filter(|u| !query(u, "jql").unwrap_or_default().starts_with("parent in"))
            .count()
    }

    fn advance(&self, ms: i64) {
        *self.now.lock().unwrap() += chrono::Duration::milliseconds(ms);
    }
}

fn setup_with(
    tokens: (Option<&str>, Option<&str>),
    gitlab_status: Option<u16>,
    extra: Value,
    transport: Option<FakeTransport>,
) -> Setup {
    let mut values: Map<String, Value> = json!({
        "jira.baseUrl": "https://acme.atlassian.net",
        "jira.email": "me@acme.com",
        "gitlab.baseUrl": "https://gitlab.test",
        "gitlab.projectIds": ["g/p"],
        "sprint.boardId": 34,
        "cache.ttlSeconds": 300
    })
    .as_object()
    .unwrap()
    .clone();
    values.extend(extra.as_object().unwrap().clone());
    let mut config = Config::default();
    config.apply(&values);

    let transport = Arc::new(transport.unwrap_or_else(|| {
        FakeTransport::new().route(
            |_, _| true,
            move |u, _| {
                if u.host_str() == Some("acme.atlassian.net") {
                    return FakeReply::from(jira_page());
                }
                if let Some(code) = gitlab_status {
                    return FakeReply::from(HttpResponse {
                        status: code,
                        headers: Default::default(),
                        body: "{}".into(),
                    });
                }
                if u.path() == "/api/v4/merge_requests"
                    || u.path().ends_with("/pipelines")
                    || u.path() == "/api/v4/events"
                {
                    return FakeReply::from(json!([]));
                }
                FakeReply::from(HttpResponse {
                    status: 404,
                    headers: Default::default(),
                    body: "{}".into(),
                })
            },
        )
    }));
    let now = Arc::new(Mutex::new(
        Utc.with_ymd_and_hms(2026, 10, 28, 0, 0, 0).unwrap(),
    ));
    let events = Arc::new(Mutex::new(Vec::new()));
    let (jira_token, gitlab_token) = (tokens.0.map(str::to_string), tokens.1.map(str::to_string));
    let clock_now = now.clone();
    let ev = events.clone();
    let deps = BoardDeps {
        config: Arc::new(move || config.clone()),
        token: Arc::new(move |k| match k {
            TokenKind::Jira => jira_token.clone(),
            TokenKind::Gitlab => gitlab_token.clone(),
            TokenKind::Github => None,
        }),
        transport: transport.clone(),
        log: Arc::new(|_: &str| {}),
        on_event: Arc::new(move |e| {
            ev.lock().unwrap().push(match e {
                BoardEvent::Source(c) => format!("{}:{:?}", source_name(c.source), c.state.status),
                BoardEvent::Error { source, .. } => format!("error:{}", source_name(source)),
            })
        }),
        clock: Arc::new(move || *clock_now.lock().unwrap()),
        timeout: Duration::from_secs(5),
    };
    Setup {
        service: BoardService::new(deps),
        transport,
        now,
        events,
    }
}

fn setup() -> Setup {
    setup_with((Some("jt"), Some("gt")), None, json!({}), None)
}

#[tokio::test]
async fn makes_no_api_call_until_asked() {
    let s = setup();
    assert_eq!(s.service.state().jira.status, SourceStatus::Idle);
    assert!(s.transport.calls().is_empty());
}

#[tokio::test]
async fn loads_on_ensure_and_serves_the_cache_within_the_ttl() {
    let s = setup();
    s.service.ensure(&[SourceId::Jira]).await;
    let jira = s.service.state().jira;
    assert_eq!(jira.status, SourceStatus::Ready);
    let data = jira.data.unwrap();
    assert_eq!(data.mine, vec!["PROJ-1"]);
    assert_eq!(data.issues["PROJ-1"].status_category, StatusCategory::Todo);
    assert_eq!(jira.updated_at.as_deref(), Some("2026-10-28T00:00:00.000Z"));
    assert_eq!(s.jira_calls(), 1);

    s.advance(299_999);
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(s.jira_calls(), 1);

    s.advance(1);
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(s.jira_calls(), 2);
}

#[tokio::test]
async fn a_ttl_of_zero_is_never_fresh() {
    let s = setup_with(
        (Some("jt"), Some("gt")),
        None,
        json!({"cache.ttlSeconds": 0}),
        None,
    );
    s.service.ensure(&[SourceId::Jira]).await;
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(s.jira_calls(), 2);
}

#[tokio::test]
async fn refresh_ignores_the_cache() {
    let s = setup();
    s.service.ensure(&[SourceId::Jira]).await;
    s.service.refresh(&[SourceId::Jira]).await;
    assert_eq!(s.jira_calls(), 2);
}

#[tokio::test]
async fn keeps_sources_independent() {
    let s = setup_with((Some("jt"), Some("gt")), Some(401), json!({}), None);
    s.service.ensure(&[SourceId::Jira, SourceId::Gitlab]).await;
    let state = s.service.state();
    assert_eq!(state.jira.status, SourceStatus::Ready);
    assert_eq!(state.gitlab.status, SourceStatus::Error);
    assert_eq!(state.gitlab.error.map(|e| e.kind), Some(UiErrorKind::Auth));
    assert!(s
        .events
        .lock()
        .unwrap()
        .contains(&"error:gitlab".to_string()));
}

#[tokio::test]
async fn reports_missing_configuration_without_calling_the_api() {
    let s = setup_with(
        (Some("jt"), None),
        None,
        json!({"sprint.boardId": null}),
        None,
    );
    s.service
        .ensure(&[SourceId::Gitlab, SourceId::Sprint, SourceId::Linearb])
        .await;
    let state = s.service.state();
    assert_eq!(state.gitlab.status, SourceStatus::Unconfigured);
    assert_eq!(
        state.gitlab.missing.unwrap()[0].id,
        MissingItemId::GitlabToken
    );
    assert_eq!(
        state
            .sprint
            .missing
            .unwrap()
            .iter()
            .map(|m| m.id)
            .collect::<Vec<_>>(),
        vec![MissingItemId::SprintBoardId]
    );
    assert_eq!(
        state
            .linearb
            .missing
            .unwrap()
            .iter()
            .map(|m| m.id)
            .collect::<Vec<_>>(),
        vec![MissingItemId::GitlabToken]
    );
    assert!(s.transport.calls().is_empty());
}

#[tokio::test]
async fn cancels_the_previous_request_when_refreshed_while_loading() {
    let first = Arc::new(AtomicBool::new(true));
    let f = first.clone();
    let transport = FakeTransport::new().route(
        |_, _| true,
        move |_, _| {
            if f.swap(false, Ordering::SeqCst) {
                FakeReply::Hang
            } else {
                FakeReply::from(jira_page())
            }
        },
    );
    let s = setup_with((Some("jt"), Some("gt")), None, json!({}), Some(transport));
    let service = s.service.clone();
    let stale = tokio::spawn(async move { service.refresh(&[SourceId::Jira]).await });
    while s.transport.calls().is_empty() {
        tokio::task::yield_now().await;
    }
    s.service.refresh(&[SourceId::Jira]).await;
    tokio::time::timeout(Duration::from_secs(2), stale)
        .await
        .expect("the stale load stops")
        .unwrap();
    assert_eq!(s.service.state().jira.status, SourceStatus::Ready);
}

#[tokio::test]
async fn does_not_start_a_second_load_for_a_source_in_flight() {
    let s = setup();
    tokio::join!(
        s.service.ensure(&[SourceId::Jira]),
        s.service.ensure(&[SourceId::Jira])
    );
    assert_eq!(s.jira_calls(), 1);
}

#[tokio::test]
async fn invalidates_and_reports_which_sources_were_in_use() {
    let s = setup();
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(
        s.service.invalidate(&[SourceId::Jira, SourceId::Gitlab]),
        vec![SourceId::Jira]
    );
    assert_eq!(s.service.state().jira.status, SourceStatus::Idle);
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(s.jira_calls(), 2);
}

#[tokio::test]
async fn emits_loading_then_ready() {
    let s = setup();
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(
        *s.events.lock().unwrap(),
        vec!["jira:Loading", "jira:Ready"]
    );
    // A stale-but-cached source shows the old data while it reloads.
    s.advance(400_000);
    s.events.lock().unwrap().clear();
    s.service.ensure(&[SourceId::Jira]).await;
    assert_eq!(
        *s.events.lock().unwrap(),
        vec!["jira:Loading", "jira:Ready"]
    );
}

#[tokio::test]
async fn exposes_hosts_and_jql_as_context() {
    let s = setup();
    let ctx = s.service.state().context;
    assert_eq!(
        (ctx.jira_host.as_str(), ctx.gitlab_host.as_str()),
        ("acme.atlassian.net", "gitlab.test")
    );
    assert!(!ctx.jql.is_empty());
    assert!(s.service.active_sources().is_empty());
}

#[tokio::test]
async fn loads_gitlab_mr_and_deploy_sources() {
    let s = setup_with(
        (Some("jt"), Some("gt")),
        None,
        json!({"deploy.components": [{"name": "host", "project": "bb/host", "tagPrefix": "host-v"}]}),
        None,
    );
    s.service
        .ensure(&[SourceId::Gitlab, SourceId::Deploy])
        .await;
    let state = s.service.state();
    assert_eq!(state.gitlab.status, SourceStatus::Ready);
    assert_eq!(state.gitlab.data.unwrap().projects[0].project, "g/p");
    // Every deploy call 404s here: the component keeps an error row, the source is ready.
    assert_eq!(state.deploy.status, SourceStatus::Ready);
    assert!(state.deploy.data.unwrap().components[0].error.is_some());
    assert_eq!(
        s.service.active_sources(),
        vec![SourceId::Gitlab, SourceId::Deploy]
    );
}

#[tokio::test]
async fn tests_each_connection() {
    let transport = FakeTransport::new()
        .on(
            Method::Get,
            "/rest/api/3/myself",
            |_, _| json!({"displayName": "Tran Gioi"}),
        )
        .on(
            Method::Get,
            "/api/v4/user",
            |_, _| json!({"username": "gioi"}),
        )
        .on(
            Method::Get,
            "/rest/agile/1.0/board/34",
            |_, _| json!({"name": "BB"}),
        )
        .on(
            Method::Get,
            "/rest/agile/1.0/board/34/sprint",
            |_, _| json!({"values": [{"name": "Sprint 7"}]}),
        );
    let s = setup_with((Some("jt"), Some("gt")), None, json!({}), Some(transport));
    let checks = s.service.test_connection().await;
    let got: Vec<(ConnectionTarget, bool, String)> = checks
        .iter()
        .map(|c| (c.target, c.ok, c.message.clone()))
        .collect();
    assert_eq!(
        got,
        vec![
            (
                ConnectionTarget::Jira,
                true,
                "Kết nối được, đăng nhập là Tran Gioi.".into()
            ),
            (
                ConnectionTarget::Gitlab,
                true,
                "Kết nối được, đăng nhập là @gioi.".into()
            ),
            (
                ConnectionTarget::Board,
                true,
                "Board \"BB\", sprint đang chạy: Sprint 7.".into()
            ),
        ]
    );

    let s = setup_with(
        (Some("jt"), None),
        None,
        json!({}),
        Some(FakeTransport::new()),
    );
    let checks = s.service.test_connection().await;
    assert!(!checks[1].ok);
    assert!(checks[1].message.starts_with("Chưa cấu hình:"));
    // Jira answers 404 for everything here.
    assert!(!checks[0].ok);
}

#[test]
fn actions_need_configuration() {
    let s = setup_with((Some("jt"), None), None, json!({}), None);
    let e = s.service.gitlab_for_actions().err().unwrap();
    assert_eq!(e.kind, UiErrorKind::Config);
    assert!(e.message.starts_with("Chưa cấu hình GitLab"));
    assert!(s.service.jira_for_actions().is_ok());
}
