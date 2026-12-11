use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use chrono::{FixedOffset, NaiveDate, TimeZone};
use futures::FutureExt;
use serde_json::{json, Value};
use tg_dock_core::config::JiraDeployment;
use tg_dock_core::http::*;
use tg_dock_core::jira::sprint::*;
use tg_dock_core::jira::JiraClient;
use tg_dock_core::models::{PushInfo, SprintDayStatus, WeekdayId::*};
use tokio_util::sync::CancellationToken;

fn tz() -> FixedOffset {
    FixedOffset::east_opt(7 * 3600).unwrap()
}
fn now() -> chrono::DateTime<FixedOffset> {
    // Tuesday 27 Oct 2026, 15:00 local time.
    tz().with_ymd_and_hms(2026, 10, 27, 15, 0, 0).unwrap()
}
fn me() -> Value {
    json!({"accountId": "me-1"})
}
fn other() -> Value {
    json!({"accountId": "other-2"})
}
fn log(date: &str, hours: f64, author: Value, comment: Option<Value>) -> Value {
    json!({"author": author, "started": format!("{date}T09:00:00.000+0700"), "timeSpentSeconds": hours * 3600.0, "comment": comment})
}
fn mine(date: &str, hours: f64) -> Value {
    log(date, hours, me(), None)
}
fn sprint() -> Value {
    json!({"id": 7, "name": "Sprint 42", "startDate": "2026-10-19T12:00:00.000Z", "endDate": "2026-10-30T12:00:00.000Z"})
}
fn push(branch: &str, title: Option<&str>, at: &str) -> PushInfo {
    PushInfo {
        project_id: 1,
        branch: branch.into(),
        commit_title: title.map(Into::into),
        commit_count: 1,
        at: at.into(),
    }
}
fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}
const WORK: [tg_dock_core::models::WeekdayId; 5] = [Mon, Tue, Wed, Thu, Fri];

fn sample() -> tg_dock_core::models::SprintReport {
    let issues = vec![
        IssueWorklogs {
            issue_key: "PROJ-142".into(),
            issue_title: "Pagination".into(),
            parent_key: None,
            worklogs: vec![
                log(
                    "2026-10-19",
                    4.0,
                    me(),
                    Some(
                        json!({"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Query"}]}]}),
                    ),
                ),
                mine("2026-10-20", 6.0),
                mine("2026-10-21", 2.5),
                mine("2026-10-23", 2.0),
                mine("2026-10-27", 2.0),
                log("2026-10-20", 3.0, other(), None),
                mine("2026-10-16", 8.0),
            ],
        },
        IssueWorklogs {
            issue_key: "PROJ-139".into(),
            issue_title: "Timezone bug".into(),
            parent_key: None,
            worklogs: vec![
                mine("2026-10-19", 3.5),
                mine("2026-10-20", 2.0),
                mine("2026-10-21", 3.5),
                mine("2026-10-22", 8.5),
                mine("2026-10-23", 6.0),
                mine("2026-10-24", 1.0),
                mine("2026-10-26", 4.0),
                mine("2026-10-27", 1.5),
            ],
        },
    ];
    let pushes = vec![
        push("feature/PROJ-142-paging", None, "2026-10-19T12:00:00.000Z"),
        push("main", Some("PROJ-142: docs"), "2026-10-20T12:00:00.000Z"),
        push("feature/PROJ-139", None, "2026-10-22T12:00:00.000Z"),
    ];
    let keys: HashSet<String> = ["PROJ-142".to_string()].into();
    let s = sprint();
    let m = me();
    build_sprint_report(SprintReportInput {
        sprint: &s,
        board_id: 34,
        issues: &issues,
        sprint_keys: &keys,
        pushes: Some(&pushes),
        fte_note: None,
        me: &m,
        hours_per_day: 8.0,
        work_days: &WORK,
        now: now(),
        base_url: "https://acme.atlassian.net",
    })
}

#[test]
fn lists_work_days_plus_off_days_with_logs() {
    let r = sample();
    let dates: Vec<String> = r.days.iter().map(|d| d.date.to_string()).collect();
    assert_eq!(
        dates,
        [
            "2026-10-19",
            "2026-10-20",
            "2026-10-21",
            "2026-10-22",
            "2026-10-23",
            "2026-10-24",
            "2026-10-26",
            "2026-10-27",
            "2026-10-28",
            "2026-10-29",
            "2026-10-30"
        ]
    );
    assert_eq!(
        (
            r.sprint.name.as_str(),
            r.sprint.start_date,
            r.sprint.end_date,
            r.sprint.board_id
        ),
        ("Sprint 42", d("2026-10-19"), d("2026-10-30"), 34)
    );
}

#[test]
fn computes_hours_fte_and_status_per_day() {
    let r = sample();
    let day = |s: &str| r.days.iter().find(|x| x.date == d(s)).unwrap();
    let d19 = day("2026-10-19");
    assert_eq!(
        (d19.hours, d19.fte, d19.status, d19.short_by),
        (7.5, Some(0.5), SprintDayStatus::Short, 0.5)
    );
    let d20 = day("2026-10-20");
    assert_eq!(
        (d20.hours, d20.fte, d20.status, d20.short_by),
        (8.0, Some(0.5), SprintDayStatus::Full, 0.0)
    );
    assert_eq!(day("2026-10-22").fte, Some(0.0));
    let t = &d19.tasks;
    assert_eq!(
        (
            t[0].issue_key.as_str(),
            t[0].hours,
            t[0].in_sprint,
            t[0].pushed,
            t[0].counted
        ),
        ("PROJ-142", 4.0, true, true, true)
    );
    assert_eq!(t[0].branches, ["feature/PROJ-142-paging"]);
    assert_eq!(
        (
            t[1].issue_key.as_str(),
            t[1].hours,
            t[1].in_sprint,
            t[1].pushed,
            t[1].counted
        ),
        ("PROJ-139", 3.5, false, false, false)
    );
    assert_eq!(d20.tasks[0].branches, ["main"]);
    assert!(d20.tasks[0].counted);
    let d24 = day("2026-10-24");
    assert_eq!(
        (d24.hours, d24.status, d24.is_work_day),
        (1.0, SprintDayStatus::Off, false)
    );
    let d27 = day("2026-10-27");
    assert_eq!(
        (d27.hours, d27.status, d27.is_today),
        (3.5, SprintDayStatus::Today, true)
    );
    let d28 = day("2026-10-28");
    assert_eq!(
        (d28.hours, d28.fte, d28.status, d28.is_future),
        (0.0, None, SprintDayStatus::Future, true)
    );
    let e = &d19.entries;
    assert_eq!(
        (
            e[0].issue_key.as_str(),
            e[0].hours,
            e[0].comment.as_deref(),
            e[0].url.as_str()
        ),
        (
            "PROJ-142",
            4.0,
            Some("Query"),
            "https://acme.atlassian.net/browse/PROJ-142"
        )
    );
    assert_eq!((e[1].issue_key.as_str(), e[1].hours), ("PROJ-139", 3.5));
}

#[test]
fn computes_sprint_totals() {
    let t = sample().totals;
    assert_eq!(
        serde_json::to_value(&t).unwrap(),
        json!({"loggedHours": 46.5, "todayHours": 3.5, "pastWorkDays": 6, "remainingWorkDays": 3, "totalWorkDays": 10,
            "expectedHoursToDate": 48.0, "expectedHoursSprint": 80.0, "fteToDate": 0.17, "fteToday": 0.0,
            "zeroFteDays": 4, "shortDays": 3, "shortHours": 6.5})
    );
}

#[test]
fn subtask_counts_through_parent_and_empty_work_day_is_zero() {
    let issues = vec![IssueWorklogs {
        issue_key: "BB-142".into(),
        issue_title: "Sub".into(),
        parent_key: Some("BB-12".into()),
        worklogs: vec![mine("2026-10-19", 8.0)],
    }];
    let pushes = vec![push("feature/BB-142", None, "2026-10-19T12:00:00.000Z")];
    let keys: HashSet<String> = ["BB-12".to_string()].into();
    let (s, m) = (sprint(), me());
    let r = build_sprint_report(SprintReportInput {
        sprint: &s,
        board_id: 34,
        issues: &issues,
        sprint_keys: &keys,
        pushes: Some(&pushes),
        fte_note: None,
        me: &m,
        hours_per_day: 8.0,
        work_days: &WORK,
        now: now(),
        base_url: "https://x",
    });
    assert_eq!(
        (r.days[0].date, r.days[0].fte),
        (d("2026-10-19"), Some(1.0))
    );
    assert_eq!(
        (r.days[1].date, r.days[1].hours, r.days[1].fte),
        (d("2026-10-20"), 0.0, Some(0.0))
    );
    assert_eq!(r.totals.fte_to_date, Some(0.17));
}

#[test]
fn no_fte_without_gitlab_data() {
    let (s, m) = (sprint(), me());
    let keys = HashSet::new();
    let r = build_sprint_report(SprintReportInput {
        sprint: &s,
        board_id: 34,
        issues: &[],
        sprint_keys: &keys,
        pushes: None,
        fte_note: Some("no gitlab".into()),
        me: &m,
        hours_per_day: 8.0,
        work_days: &WORK,
        now: now(),
        base_url: "https://x",
    });
    assert!(!r.fte_available);
    assert_eq!(r.fte_note.as_deref(), Some("no gitlab"));
    assert_eq!(r.totals.fte_to_date, None);
    assert_eq!(r.days[0].fte, None);
}

#[test]
fn two_year_sprint_is_capped() {
    let s = json!({"id": 1, "name": "Long", "startDate": "2026-01-01T12:00:00.000Z", "endDate": "2027-12-31T12:00:00.000Z"});
    let (m, keys) = (me(), HashSet::new());
    let all = [Mon, Tue, Wed, Thu, Fri, Sat, Sun];
    let r = build_sprint_report(SprintReportInput {
        sprint: &s,
        board_id: 1,
        issues: &[],
        sprint_keys: &keys,
        pushes: None,
        fte_note: None,
        me: &m,
        hours_per_day: 8.0,
        work_days: &all,
        now: now(),
        base_url: "https://x",
    });
    assert_eq!(r.days.len(), 366);
}

#[test]
fn helpers() {
    assert!(is_same_user(
        Some(&json!({"accountId": "a"})),
        &json!({"accountId": "a"})
    ));
    assert!(!is_same_user(
        Some(&json!({"accountId": "a"})),
        &json!({"accountId": "b"})
    ));
    assert!(is_same_user(
        Some(&json!({"name": "an", "key": "JIRAUSER1"})),
        &json!({"name": "an"})
    ));
    assert!(!is_same_user(None, &me()));
    assert_eq!(
        worklog_date(Some("2026-10-19T23:30:00.000+0700")),
        Some(d("2026-10-19"))
    );
    assert_eq!(worklog_date(None), None);
}

#[tokio::test]
async fn loads_active_sprint_and_worklogs() {
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/rest/agile/1.0/board/34/sprint", |_, _| json!({"values": [sprint()]}))
            .on(Method::Get, "/rest/api/3/myself", |_, _| me())
            .route(|u, _| query(u, "jql").as_deref() == Some("sprint = 7"), |_, _| json!({"issues": [{"key": "PROJ-1", "fields": {}}], "isLast": true}))
            .on(Method::Get, "/rest/api/3/search/jql", |_, _| json!({"issues": [{"key": "PROJ-1", "fields": {"summary": "S"}}], "isLast": true}))
            .on(Method::Get, "/rest/api/3/issue/PROJ-1/worklog", |_, _| json!({"total": 1, "worklogs": [mine("2026-10-20", 8.0)]})),
    );
    let client = JiraClient::new(
        Http::new(t.clone()),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "e",
        "t",
    );
    let requests = Arc::new(Mutex::new(Vec::<NaiveDate>::new()));
    let r2 = requests.clone();
    let load = move |after: NaiveDate| {
        r2.lock().unwrap().push(after);
        async {
            Ok(vec![push(
                "feature/PROJ-1",
                None,
                "2026-10-20T12:00:00.000Z",
            )])
        }
        .boxed()
    };
    let cancel = CancellationToken::new();
    let report = load_sprint_report(
        &client,
        SprintLoadOptions {
            board_id: 34,
            hours_per_day: 8.0,
            work_days: &WORK,
            load_pushes: Some(&load),
            now: now(),
            cancel: &cancel,
            log: None,
        },
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(report.totals.logged_hours, 8.0);
    // Every issue of `sprint = 7` is carried, for "Ready for test".
    let keys: Vec<_> = report.issues.iter().map(|i| i.key.as_str()).collect();
    assert_eq!(keys, ["PROJ-1"]);
    assert_eq!(*requests.lock().unwrap(), [d("2026-10-18")]);
    assert_eq!(
        report
            .days
            .iter()
            .find(|x| x.date == d("2026-10-20"))
            .unwrap()
            .fte,
        Some(1.0)
    );
    let search = t
        .call_urls()
        .into_iter()
        .find(|u| query(u, "jql").is_some_and(|q| q.starts_with("worklogAuthor")))
        .unwrap();
    assert_eq!(
        query(&search, "jql").unwrap(),
        r#"worklogAuthor = currentUser() AND worklogDate >= "2026-10-19" AND worklogDate <= "2026-10-27""#
    );
    assert_eq!(query(&search, "fields").as_deref(), Some("summary,parent"));
}

#[tokio::test]
async fn returns_none_without_an_active_sprint() {
    let t = Arc::new(
        FakeTransport::new()
            .route(
                |u, _| u.path().ends_with("/sprint"),
                |_, _| json!({"values": []}),
            )
            .route(|u, _| u.path().ends_with("/myself"), |_, _| me()),
    );
    let client = JiraClient::new(
        Http::new(t),
        JiraDeployment::Cloud,
        "https://acme.atlassian.net",
        "e",
        "t",
    );
    let cancel = CancellationToken::new();
    let r = load_sprint_report(
        &client,
        SprintLoadOptions {
            board_id: 34,
            hours_per_day: 8.0,
            work_days: &[Mon],
            load_pushes: None,
            now: now(),
            cancel: &cancel,
            log: None,
        },
    )
    .await
    .unwrap();
    assert!(r.is_none());
}
