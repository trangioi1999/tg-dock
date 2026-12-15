use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tg_dock_core::config::JiraDeployment;
use tg_dock_core::http::*;
use tg_dock_core::jira::mapper::*;
use tg_dock_core::jira::tasks::load_jira_data;
use tg_dock_core::jira::JiraClient;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn issue(key: &str, extra: Value) -> Value {
    let mut fields = json!({
        "summary": format!("Summary {key}"),
        "status": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}},
        "priority": {"name": "High"},
        "issuetype": {"name": "Story"},
        "updated": "2026-10-28T09:37:00.000+0700"
    });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    json!({"id": key, "key": key, "fields": fields})
}

fn client(
    t: Arc<FakeTransport>,
    deployment: JiraDeployment,
    base: &str,
    email: &str,
    token: &str,
) -> JiraClient {
    JiraClient::new(Http::new(t), deployment, base, email, token)
}

fn none() -> CancellationToken {
    CancellationToken::new()
}

#[test]
fn maps_status_categories() {
    assert_eq!(map_status_category(Some("new")), StatusCategory::Todo);
    assert_eq!(
        map_status_category(Some("indeterminate")),
        StatusCategory::Inprogress
    );
    assert_eq!(map_status_category(Some("done")), StatusCategory::Done);
    assert_eq!(
        map_status_category(Some("undefined")),
        StatusCategory::Unknown
    );
    assert_eq!(map_status_category(None), StatusCategory::Unknown);
}

#[test]
fn parses_jira_timestamps_with_compact_offsets() {
    assert_eq!(
        to_iso_date(Some("2026-10-28T09:37:00.000+0700")),
        "2026-10-28T02:37:00.000Z"
    );
    assert_eq!(
        to_iso_date(Some("2026-10-28T09:37:00.000Z")),
        "2026-10-28T09:37:00.000Z"
    );
    assert_eq!(to_iso_date(Some("garbage")), "");
    assert_eq!(to_iso_date(None), "");
}

#[test]
fn reads_levels() {
    assert_eq!(
        issue_level(Some(&json!({"name": "Epic", "hierarchyLevel": 1}))),
        IssueLevel::Epic
    );
    assert_eq!(
        issue_level(Some(&json!({"name": "Story", "hierarchyLevel": 0}))),
        IssueLevel::Standard
    );
    assert_eq!(
        issue_level(Some(
            &json!({"name": "Sub-task", "hierarchyLevel": -1, "subtask": true})
        )),
        IssueLevel::Subtask
    );
    assert_eq!(
        issue_level(Some(&json!({"name": "Epic"}))),
        IssueLevel::Epic
    );
    assert_eq!(
        issue_level(Some(&json!({"name": "Sub-task", "subtask": true}))),
        IssueLevel::Subtask
    );
    assert_eq!(issue_level(None), IssueLevel::Standard);
}

#[test]
fn maps_an_issue() {
    let item = map_issue(&issue("PROJ-1", json!({})), "https://acme.atlassian.net");
    assert_eq!(
        serde_json::to_value(&item).unwrap(),
        json!({"source": "jira", "key": "PROJ-1", "title": "Summary PROJ-1", "status": "In Progress",
            "statusCategory": "inprogress", "priority": "High", "type": "Story", "level": "standard",
            "updatedAt": "2026-10-28T02:37:00.000Z", "url": "https://acme.atlassian.net/browse/PROJ-1"})
    );
    let item = map_issue(
        &json!({"key": "BB-142", "fields": {"parent": {"key": "BB-12"}, "duedate": "2026-10-27", "timespent": 21600,
            "timeoriginalestimate": 28800, "timeestimate": 7200, "assignee": {"displayName": "An"}}}),
        "https://x.atlassian.net",
    );
    assert_eq!(item.parent_key.as_deref(), Some("BB-12"));
    assert_eq!(item.due_date.unwrap().to_string(), "2026-10-27");
    assert_eq!(
        (
            item.time_spent_seconds,
            item.original_estimate_seconds,
            item.remaining_estimate_seconds
        ),
        (Some(21600), Some(28800), Some(7200))
    );
    assert_eq!(item.assignee.as_deref(), Some("An"));
}

#[test]
fn tolerates_missing_fields() {
    let item = map_issue(&json!({"key": "X-1"}), "https://j.test");
    assert_eq!(
        (
            item.title.as_str(),
            item.status.as_str(),
            item.status_category,
            item.priority.clone()
        ),
        ("", "", StatusCategory::Unknown, None)
    );
    assert_eq!(
        map_issue(&issue("X-2", json!({"priority": null})), "https://j.test").priority,
        None
    );
    assert_eq!(
        map_issue(
            &issue("X-3", json!({"duedate": "soon", "timespent": "1h"})),
            "https://j.test"
        )
        .due_date,
        None
    );
}

#[tokio::test]
async fn cloud_uses_search_jql_with_basic_auth_and_token_pagination() {
    let t = Arc::new(
        FakeTransport::new()
            .route(|u, _| u.path() == "/rest/api/3/search/jql" && query(u, "nextPageToken").is_none(), |_, _| {
                json!({"issues": [issue("A-1", json!({})), issue("A-2", json!({}))], "nextPageToken": "p2", "isLast": false})
            })
            .route(|u, _| query(u, "nextPageToken").as_deref() == Some("p2"), |_, _| json!({"issues": [issue("A-3", json!({}))], "isLast": true})),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "me@acme.com",
        "tok",
    );
    let issues = c
        .search("assignee = currentUser()", 50, &none())
        .await
        .unwrap();
    let keys: Vec<_> = issues.iter().map(|i| i["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["A-1", "A-2", "A-3"]);
    let urls = t.call_urls();
    assert_eq!(
        query(&urls[0], "jql").as_deref(),
        Some("assignee = currentUser()")
    );
    assert_eq!(query(&urls[0], "maxResults").as_deref(), Some("50"));
    assert_eq!(
        query(&urls[0], "fields").as_deref(),
        Some("summary,status,priority,issuetype,updated,assignee,project,parent,duedate,timespent,timeoriginalestimate,timeestimate")
    );
    assert_eq!(
        t.calls()[0].header("authorization"),
        Some("Basic bWVAYWNtZS5jb206dG9r")
    );
    assert_eq!(query(&urls[1], "maxResults").as_deref(), Some("48"));
}

#[tokio::test]
async fn stops_at_max_results_and_on_a_repeated_token() {
    let page = json!({"issues": (0..100).map(|i| issue(&format!("A-{i}"), json!({}))).collect::<Vec<_>>(), "nextPageToken": "same", "isLast": false});
    let t = Arc::new(FakeTransport::new().route(
        |u, _| u.path() == "/rest/api/3/search/jql",
        move |_, _| page.clone(),
    ));
    let c = client(
        t.clone(),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "e",
        "t",
    );
    assert_eq!(c.search("x", 150, &none()).await.unwrap().len(), 150);
    assert_eq!(t.calls().len(), 2);
    let t2 = Arc::new(FakeTransport::new().route(|u, _| u.path() == "/rest/api/3/search/jql", {
        let p = json!({"issues": [issue("A-1", json!({}))], "nextPageToken": "same", "isLast": false});
        move |_, _| p.clone()
    }));
    let c = client(
        t2.clone(),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "e",
        "t",
    );
    assert_eq!(c.search("x", 50, &none()).await.unwrap().len(), 2);
    assert_eq!(t2.calls().len(), 2);
}

#[tokio::test]
async fn reads_active_sprints_and_worklogs() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/rest/agile/1.0/board/34/sprint",
                |_, _| json!({"values": [{"id": 7, "name": "Sprint 42", "state": "active"}]}),
            )
            .on(Method::Get, "/rest/api/3/issue/A-1/worklog", |u, _| {
                if query(u, "startAt").as_deref() == Some("0") {
                    json!({"startAt": 0, "maxResults": 1, "total": 2, "worklogs": [{"id": "1"}]})
                } else {
                    json!({"startAt": 1, "maxResults": 1, "total": 2, "worklogs": [{"id": "2"}]})
                }
            }),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "e",
        "t",
    );
    assert_eq!(
        c.active_sprints(34, &none()).await.unwrap()[0]["name"],
        "Sprint 42"
    );
    let ids: Vec<_> = c
        .issue_worklogs("A-1", Some(1000), &none())
        .await
        .unwrap()
        .iter()
        .map(|w| w["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(ids, ["1", "2"]);
    assert_eq!(
        query(&t.call_urls()[1], "startedAfter").as_deref(),
        Some("1000")
    );
}

#[tokio::test]
async fn server_uses_api_2_search_with_bearer_pat_and_start_at() {
    let t = Arc::new(FakeTransport::new().on(Method::Get, "/jira/rest/api/2/search", |u, _| {
        if query(u, "startAt").as_deref() == Some("0") {
            json!({"startAt": 0, "maxResults": 2, "total": 3, "issues": [issue("S-1", json!({})), issue("S-2", json!({}))]})
        } else {
            json!({"startAt": 2, "maxResults": 2, "total": 3, "issues": [issue("S-3", json!({}))]})
        }
    }));
    let c = client(
        t.clone(),
        JiraDeployment::Server,
        "https://intra.test/jira",
        "",
        "pat",
    );
    let keys: Vec<_> = c
        .search("project = S", 10, &none())
        .await
        .unwrap()
        .iter()
        .map(|i| i["key"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(keys, ["S-1", "S-2", "S-3"]);
    assert_eq!(t.calls()[0].header("authorization"), Some("Bearer pat"));
    assert_eq!(query(&t.call_urls()[1], "startAt").as_deref(), Some("2"));
}

fn raw(key: &str, ty: &str, level: i64, parent: Option<&str>) -> Value {
    json!({"key": key, "fields": {"summary": key, "issuetype": {"name": ty, "hierarchyLevel": level, "subtask": level < 0},
        "status": {"name": "To Do", "statusCategory": {"key": "new"}}, "parent": parent.map(|p| json!({"key": p}))}})
}

#[tokio::test]
async fn load_adds_parents_and_sibling_subtasks() {
    let jql = |want: &'static str| {
        move |u: &url::Url, _: &HttpRequest| query(u, "jql").as_deref() == Some(want)
    };
    let t = Arc::new(
        FakeTransport::new()
            .route(jql("assignee = currentUser()"), |_, _| json!({"issues": [raw("BB-142", "Sub-task", -1, Some("BB-12"))], "isLast": true}))
            .route(jql("key in (BB-12)"), |_, _| json!({"issues": [raw("BB-12", "Story", 0, Some("BB-10"))], "isLast": true}))
            .route(jql("key in (BB-10)"), |_, _| json!({"issues": [raw("BB-10", "Epic", 1, None)], "isLast": true}))
            .route(|u, _| query(u, "jql").is_some_and(|q| q.starts_with("parent in (BB-12)")), |_, _| {
                json!({"issues": [raw("BB-142", "Sub-task", -1, Some("BB-12")), raw("BB-145", "Sub-task", -1, Some("BB-12"))], "isLast": true})
            }),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Cloud,
        "https://x.atlassian.net",
        "e",
        "t",
    );
    let data = load_jira_data(&c, "assignee = currentUser()", 50, &none(), None)
        .await
        .unwrap();
    assert_eq!(data.mine, ["BB-142"]);
    let mut keys: Vec<_> = data.issues.keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["BB-10", "BB-12", "BB-142", "BB-145"]);
    assert_eq!(data.tree[0].key, "BB-10");
    let subs: Vec<_> = data.tree[0].children[0]
        .children
        .iter()
        .map(|n| n.key.as_str())
        .collect();
    assert_eq!(subs, ["BB-142", "BB-145"]);
    assert_eq!(t.calls().len(), 4);
}

#[tokio::test]
async fn load_still_returns_my_issues_when_enrichment_fails() {
    let logs = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = logs.clone();
    let log: Log = Arc::new(move |m: &str| sink.lock().unwrap().push(m.to_string()));
    let t = Arc::new(
        FakeTransport::new()
            .route(|u, _| query(u, "jql").as_deref() == Some("mine"), |_, _| json!({"issues": [raw("BB-142", "Sub-task", -1, Some("BB-12"))], "isLast": true}))
            .route(|_, _| true, |_, _| HttpResponse::json(400, &json!({"errorMessages": ["no permission"]}))),
    );
    let c = client(
        t,
        JiraDeployment::Cloud,
        "https://x.atlassian.net",
        "e",
        "t",
    );
    let data = load_jira_data(&c, "mine", 50, &none(), Some(&log))
        .await
        .unwrap();
    assert_eq!(data.mine, ["BB-142"]);
    assert_eq!(
        data.tree.iter().map(|n| n.key.as_str()).collect::<Vec<_>>(),
        ["BB-142"]
    );
    assert!(logs.lock().unwrap()[0].contains("Could not load parent"));
}

fn transitions_body() -> Value {
    json!({"transitions": [
        {"id": "21", "name": "Start progress", "hasScreen": false,
         "to": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}}},
        {"id": 31, "name": "Close", "hasScreen": true,
         "to": {"name": "Done", "statusCategory": {"key": "done"}}},
        {"name": "no id"}
    ]})
}

#[tokio::test]
async fn lists_the_transitions_an_issue_allows() {
    use tg_dock_core::jira::status::*;
    let t = Arc::new(FakeTransport::new().on(
        Method::Get,
        "/rest/api/3/issue/BB-1948/transitions",
        |_, _| transitions_body(),
    ));
    let c = client(
        t,
        JiraDeployment::Cloud,
        "https://x.atlassian.net",
        "a@b.c",
        "t",
    );
    let list = list_transitions(&c, "BB-1948", &none()).await.unwrap();
    assert_eq!(
        list,
        vec![
            JiraTransition {
                id: "21".into(),
                name: "Start progress".into(),
                to_status: "In Progress".into(),
                to_category: StatusCategory::Inprogress,
                has_screen: false,
            },
            JiraTransition {
                id: "31".into(),
                name: "Close".into(),
                to_status: "Done".into(),
                to_category: StatusCategory::Done,
                has_screen: true,
            },
        ]
    );
}

#[tokio::test]
async fn moves_an_issue_only_through_an_offered_transition() {
    use tg_dock_core::jira::status::*;
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/rest/api/2/issue/BB-1/transitions", |_, _| {
                transitions_body()
            })
            .on(
                Method::Post,
                "/rest/api/2/issue/BB-1/transitions",
                |_, _| HttpResponse {
                    status: 204,
                    headers: Default::default(),
                    body: String::new(),
                },
            ),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Server,
        "https://jira.acme.vn",
        "",
        "pat",
    );
    let moved = transition_issue(&c, "BB-1", "31", None, &[], &none())
        .await
        .unwrap();
    assert_eq!(moved.map(|m| m.to_status), Some("Done".into()));
    let post = t
        .calls()
        .into_iter()
        .find(|r| r.method == Method::Post)
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(post.body.as_deref().unwrap()).unwrap(),
        json!({"transition": {"id": "31"}})
    );
    // A transition the workflow no longer offers is not sent.
    assert_eq!(
        transition_issue(&c, "BB-1", "99", None, &[], &none())
            .await
            .unwrap(),
        None
    );
    assert_eq!(
        t.calls()
            .iter()
            .filter(|r| r.method == Method::Post)
            .count(),
        1
    );
}

#[tokio::test]
async fn a_transition_can_log_the_time_its_screen_asks_for() {
    use tg_dock_core::jira::status::*;
    use tg_dock_core::jira::worklog::WorklogInput;
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/rest/api/2/issue/BB-1/transitions", |_, _| {
                transitions_body()
            })
            .on(
                Method::Post,
                "/rest/api/2/issue/BB-1/transitions",
                |_, _| HttpResponse {
                    status: 204,
                    headers: Default::default(),
                    body: String::new(),
                },
            ),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Server,
        "https://jira.acme.vn",
        "",
        "pat",
    );
    let w = WorklogInput {
        started: "2026-12-10T08:00:00.000+0700".into(),
        seconds: 5400,
        comment: Some("done".into()),
    };
    transition_issue(&c, "BB-1", "31", Some(&w), &[], &none())
        .await
        .unwrap();
    let post = t
        .calls()
        .into_iter()
        .find(|r| r.method == Method::Post)
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(post.body.as_deref().unwrap()).unwrap(),
        json!({
            "transition": {"id": "31"},
            "update": {"worklog": [{"add": {"started": "2026-12-10T08:00:00.000+0700", "timeSpent": "90m", "comment": "done"}}]}
        })
    );
}

#[tokio::test]
async fn logs_work_with_a_comment_in_each_api_version() {
    use tg_dock_core::jira::worklog::*;
    for (deployment, path, comment) in [
        (
            JiraDeployment::Cloud,
            "/rest/api/3/issue/BB-1974/worklog",
            json!({"type": "doc", "version": 1, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "API done"}]}]}),
        ),
        (
            JiraDeployment::Server,
            "/rest/api/2/issue/BB-1974/worklog",
            json!("API done"),
        ),
    ] {
        let t = Arc::new(FakeTransport::new().on(Method::Post, path, |_, _| json!({"id": "1"})));
        let c = client(t.clone(), deployment, "https://jira.test", "a@b.c", "t");
        log_work(
            &c,
            "BB-1974",
            "2026-12-08T09:00:00.000+0700",
            5400,
            Some(" API done "),
            &none(),
        )
        .await
        .unwrap();
        let body: Value = serde_json::from_str(t.calls()[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(
            body,
            json!({"started": "2026-12-08T09:00:00.000+0700", "timeSpentSeconds": 5400, "comment": comment})
        );
    }
}

#[test]
fn checks_a_worklog_before_sending() {
    use tg_dock_core::jira::worklog::*;
    assert_eq!(check_worklog("2026-12-08T09:00:00.000+0700", 3600), None);
    assert!(check_worklog("2026-12-08 09:00", 3600).is_some());
    assert!(check_worklog("2026-12-08T09:00:00.000+0700", 30).is_some());
    assert!(check_worklog("2026-12-08T09:00:00.000+0700", 25 * 3600).is_some());
}

fn editmeta_body() -> Value {
    json!({"fields": {
        "summary": {"name": "Summary", "schema": {"type": "string"}},
        "duedate": {"name": "Due date", "schema": {"type": "date", "system": "duedate"}},
        "customfield_10015": {"name": "Start date", "schema": {"type": "date"}},
        "customfield_10020": {"name": "Start time", "schema": {"type": "datetime"}},
        "customfield_10300": {"name": "End date", "schema": {"type": "date"}}
    }})
}

#[test]
fn picks_the_start_and_end_date_fields_by_name() {
    use tg_dock_core::jira::status::*;
    let d = pick_date_fields(&editmeta_body());
    assert_eq!(
        d.start.map(|f| (f.id, f.name)),
        Some(("customfield_10015".into(), "Start date".into()))
    );
    // "End date" wins over "Due date"; a date-time field is never picked.
    assert_eq!(d.end.map(|f| f.id), Some("customfield_10300".into()));

    let only_due = json!({"fields": {"duedate": {"name": "Hạn chót", "schema": {"type": "date", "system": "duedate"}}}});
    let d = pick_date_fields(&only_due);
    assert_eq!(d.start, None);
    assert_eq!(d.end.map(|f| f.id), Some("duedate".into()));

    assert_eq!(pick_date_fields(&json!({})), IssueDates::default());
}

#[test]
fn checks_dates_before_sending_them() {
    use tg_dock_core::jira::status::*;
    let d = |v: Option<&str>| {
        vec![DateInput {
            field: "duedate".into(),
            value: v.map(str::to_string),
        }]
    };
    assert_eq!(check_dates(&d(Some("2026-12-15"))), None);
    assert_eq!(check_dates(&d(None)), None);
    assert!(check_dates(&d(Some("15/12/2026"))).is_some());
    assert!(check_dates(&[DateInput {
        field: " ".into(),
        value: None
    }])
    .is_some());
}

#[tokio::test]
async fn reads_the_dates_an_issue_holds() {
    use tg_dock_core::jira::status::*;
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/rest/api/3/issue/BB-7/editmeta", |_, _| editmeta_body())
            .on(Method::Get, "/rest/api/3/issue/BB-7", |u, _| {
                assert_eq!(query(u, "fields").as_deref(), Some("customfield_10015,customfield_10300"));
                json!({"key": "BB-7", "fields": {"customfield_10015": "2026-12-01", "customfield_10300": null}})
            }),
    );
    let c = client(
        t,
        JiraDeployment::Cloud,
        "https://x.atlassian.net",
        "a@b.c",
        "t",
    );
    let d = issue_dates(&c, "BB-7", &none()).await.unwrap();
    assert_eq!(d.start.and_then(|f| f.value), Some("2026-12-01".into()));
    assert_eq!(
        d.end.map(|f| (f.name, f.value)),
        Some(("End date".into(), None))
    );
}

#[tokio::test]
async fn sets_the_dates_before_moving_the_issue() {
    use tg_dock_core::jira::status::*;
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/rest/api/3/issue/BB-1/transitions", |_, _| {
                transitions_body()
            })
            .on(Method::Put, "/rest/api/3/issue/BB-1", |_, _| HttpResponse {
                status: 204,
                headers: Default::default(),
                body: String::new(),
            })
            .on(
                Method::Post,
                "/rest/api/3/issue/BB-1/transitions",
                |_, _| HttpResponse {
                    status: 204,
                    headers: Default::default(),
                    body: String::new(),
                },
            ),
    );
    let c = client(
        t.clone(),
        JiraDeployment::Cloud,
        "https://x.atlassian.net",
        "a@b.c",
        "t",
    );
    let dates = [
        DateInput {
            field: "customfield_10015".into(),
            value: Some("2026-12-15".into()),
        },
        DateInput {
            field: "duedate".into(),
            value: None,
        },
    ];
    let moved = transition_issue(&c, "BB-1", "21", None, &dates, &none())
        .await
        .unwrap();
    assert_eq!(moved.map(|m| m.to_status), Some("In Progress".into()));
    let writes: Vec<_> = t
        .calls()
        .into_iter()
        .filter(|r| r.method != Method::Get)
        .collect();
    assert_eq!(
        writes.iter().map(|r| r.method).collect::<Vec<_>>(),
        [Method::Put, Method::Post]
    );
    assert_eq!(
        serde_json::from_str::<Value>(writes[0].body.as_deref().unwrap()).unwrap(),
        json!({"fields": {"customfield_10015": "2026-12-15", "duedate": null}})
    );
}
