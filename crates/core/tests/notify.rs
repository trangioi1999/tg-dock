use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{json, Value};
use tg_dock_core::board::{BoardContext, BoardState};
use tg_dock_core::config::{Config, NotifyConfig};
use tg_dock_core::models::*;
use tg_dock_core::notify::*;

fn cfg() -> NotifyConfig {
    Config::default().notify
}

fn mr(iid: u64, approved: bool) -> Value {
    json!({"source": "gitlab", "id": iid, "iid": iid, "projectId": 7, "reference": format!("g/p!{iid}"), "title": format!("MR {iid}"), "draft": false, "sourceBranch": "f", "targetBranch": "develop", "roles": ["reviewer"], "updatedAt": "2026-12-07T00:00:00Z", "url": "u", "approvedByMe": approved})
}

fn lists(review: Vec<Value>) -> MergeRequestLists {
    serde_json::from_value(json!({"review": review, "assigned": [], "created": [], "me": "me"}))
        .unwrap()
}

fn linearb(items: &[(u64, &[&str])]) -> LinearbData {
    let items: Vec<Value> = items
        .iter()
        .map(|(iid, ids)| {
            let threads: Vec<Value> = ids
                .iter()
                .map(|id| json!({"id": id, "author": "linearb", "body": "b", "createdAt": "c", "replies": 0, "resolved": false}))
                .collect();
            json!({"mr": mr(*iid, false), "threads": threads})
        })
        .collect();
    serde_json::from_value(json!({"items": items, "bot": "linearb"})).unwrap()
}

fn run(id: &str, status: &str) -> ReviewRun {
    serde_json::from_value(json!({"id": id, "status": status, "agent": "claude", "projectId": 7, "mrIid": 482, "discussionIds": ["a", "b"], "log": [], "resolvedIds": [], "createdAt": "c", "diffStat": " a | 2 +\n 2 files changed, 2 insertions(+)", "error": "boom"})).unwrap()
}

#[test]
fn first_load_sets_the_baseline_only() {
    let mut n = Notifier::default();
    assert!(n
        .on_mr(&lists(vec![mr(1, false)]), &cfg(), "linearb")
        .is_empty());
    assert!(n.on_linearb(&linearb(&[(1, &["a"])]), &cfg()).is_empty());
    assert!(n.on_runs(&[run("r", "coding")], &cfg()).is_empty());
}

#[test]
fn new_mrs_to_review_are_announced_once() {
    let mut n = Notifier::default();
    n.on_mr(&lists(vec![mr(1, false)]), &cfg(), "linearb");
    let out = n.on_mr(
        &lists(vec![mr(1, false), mr(2, false), mr(3, true)]),
        &cfg(),
        "linearb",
    );
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].kind, NoticeKind::Review);
    assert_eq!(out[0].title, "MR mới cần bạn review");
    assert_eq!(out[0].body, "MR 2");
    assert_eq!(out[0].meta.as_deref(), Some("!2 · p"));
    assert_eq!(out[0].target, NavTarget::focus("mr", "7:2"));
    assert!(!out[0].is_summary());
    assert!(n
        .on_mr(&lists(vec![mr(1, false), mr(2, false)]), &cfg(), "linearb")
        .is_empty());
    let out = n.on_mr(&lists(vec![mr(4, false), mr(5, false)]), &cfg(), "linearb");
    assert_eq!(out[0].title, "2 MR mới cần bạn review");
    assert_eq!(out[0].body, "!4 MR 4\n!5 MR 5");
    assert_eq!(out[0].target, NavTarget::screen("mr"));
    assert!(out[0].is_summary());
}

#[test]
fn a_review_notice_names_the_author_links_gitlab_and_folds_long_lists() {
    let mut n = Notifier::default();
    n.on_mr(&lists(vec![]), &cfg(), "linearb");
    let mut one = mr(1393, false);
    one["author"] = user("an");
    one["reference"] = json!("bank/credit/credit-service!1393");
    one["url"] =
        json!("https://gitlab.example.com/bank/credit/credit-service/-/merge_requests/1393");
    let out = n.on_mr(&lists(vec![one]), &cfg(), "linearb");
    assert_eq!(out[0].title, "Name an cần bạn review");
    assert_eq!(out[0].meta.as_deref(), Some("!1393 · credit-service"));
    assert!(out[0].url.as_deref().unwrap().ends_with("/1393"));
    assert_eq!(out[0].kind.action(out[0].is_summary()), "Review");

    let mut n = Notifier::default();
    n.on_mr(&lists(vec![]), &cfg(), "linearb");
    let out = n.on_mr(
        &lists((1..=5).map(|i| mr(i, false)).collect()),
        &cfg(),
        "linearb",
    );
    assert_eq!(out[0].body, "!1 MR 1\n!2 MR 2\n!3 MR 3\nvà 2 MR khác");
    assert_eq!(out[0].kind.action(true), "Xem MR");
}

fn user(u: &str) -> Value {
    json!({"username": u, "name": format!("Name {u}")})
}

/// An MR I opened (`author` "me") or that `author` opened and assigned to me.
fn mine(iid: u64, author: &str, approvers: &[&str], comments: &[(u64, &str)], notes: u32) -> Value {
    let role = if author == "me" { "author" } else { "assignee" };
    json!({"source": "gitlab", "id": iid, "iid": iid, "projectId": 7, "reference": format!("g/p!{iid}"), "title": format!("MR {iid}"), "draft": false, "sourceBranch": "f", "targetBranch": "develop", "roles": [role], "updatedAt": "2026-12-07T00:00:00Z", "url": "u", "author": user(author),
        "approvals": {"approvedBy": approvers.iter().map(|a| user(a)).collect::<Vec<_>>()},
        "userNotesCount": notes,
        "recentComments": comments.iter().map(|(id, a)| json!({"id": id, "author": user(a)})).collect::<Vec<_>>()})
}

fn my_lists(assigned: Vec<Value>, created: Vec<Value>) -> MergeRequestLists {
    serde_json::from_value(
        json!({"review": [], "assigned": assigned, "created": created, "me": "me"}),
    )
    .unwrap()
}

#[test]
fn mrs_assigned_to_me_by_others_are_announced() {
    let mut n = Notifier::default();
    assert!(n
        .on_mr(&my_lists(vec![], vec![]), &cfg(), "linearb")
        .is_empty());
    let out = n.on_mr(
        &my_lists(
            vec![mine(9, "an", &[], &[], 0), mine(10, "me", &[], &[], 0)],
            vec![],
        ),
        &cfg(),
        "linearb",
    );
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].kind, NoticeKind::Assigned);
    assert_eq!(out[0].title, "Name an giao MR cho bạn");
    assert_eq!(out[0].body, "MR 9");
    assert_eq!(out[0].meta.as_deref(), Some("!9 · p"));
    assert_eq!(out[0].target, NavTarget::focus("mr", "7:9"));
}

#[test]
fn approvals_and_comments_on_my_mrs_are_announced() {
    let mut n = Notifier::default();
    n.on_mr(
        &my_lists(vec![], vec![mine(1, "me", &[], &[(5, "an")], 1)]),
        &cfg(),
        "linearb",
    );
    let out = n.on_mr(
        &my_lists(
            vec![],
            // bob approves; bob and the LinearB bot comment; I reply myself (count, no entry).
            vec![mine(
                1,
                "me",
                &["bob"],
                &[(9, "linearb"), (8, "bob"), (5, "an")],
                4,
            )],
        ),
        &cfg(),
        "linearb",
    );
    let titles: Vec<&str> = out.iter().map(|n| n.title.as_str()).collect();
    assert_eq!(
        titles,
        [
            "Name bob đã approve MR của bạn",
            "Name bob vừa comment trên MR của bạn"
        ]
    );
    assert_eq!(out[1].body, "MR 1");
    assert_eq!(out[1].meta.as_deref(), Some("!1 · p · 1 comment mới"));
    // Nothing new: nothing announced.
    assert!(n
        .on_mr(
            &my_lists(
                vec![],
                vec![mine(
                    1,
                    "me",
                    &["bob"],
                    &[(9, "linearb"), (8, "bob"), (5, "an")],
                    4
                )]
            ),
            &cfg(),
            "linearb"
        )
        .is_empty());
}

#[test]
fn comments_that_failed_to_load_are_not_replayed() {
    let mut n = Notifier::default();
    // Last load could not read the comments: the count is known, the list is empty.
    n.on_mr(
        &my_lists(vec![], vec![mine(1, "me", &[], &[], 2)]),
        &cfg(),
        "linearb",
    );
    let out = n.on_mr(
        &my_lists(vec![], vec![mine(1, "me", &[], &[(2, "an"), (1, "an")], 2)]),
        &cfg(),
        "linearb",
    );
    assert!(out.is_empty());
}

#[test]
fn activity_notices_follow_their_toggle() {
    let mut off = cfg();
    off.mr_activity = false;
    let mut n = Notifier::default();
    n.on_mr(
        &my_lists(vec![], vec![mine(1, "me", &[], &[], 0)]),
        &off,
        "linearb",
    );
    assert!(n
        .on_mr(
            &my_lists(vec![], vec![mine(1, "me", &["bob"], &[(3, "bob")], 1)]),
            &off,
            "linearb"
        )
        .is_empty());
}

#[test]
fn new_linearb_threads_per_mr_and_folded_when_many() {
    let mut n = Notifier::default();
    n.on_linearb(&linearb(&[(1, &["a"])]), &cfg());
    let out = n.on_linearb(&linearb(&[(1, &["a", "b", "c"]), (2, &["d"])]), &cfg());
    assert_eq!(
        out.iter().map(|x| x.title.as_str()).collect::<Vec<_>>(),
        vec![
            "LinearB để lại 2 comment mới",
            "LinearB để lại 1 comment mới"
        ]
    );
    assert_eq!(out[0].meta.as_deref(), Some("!1 · p"));
    assert_eq!(out[0].target, NavTarget::focus("review", "7:1"));
    let out = n.on_linearb(
        &linearb(&[(1, &["a", "e"]), (2, &["f"]), (3, &["g"]), (4, &["h"])]),
        &cfg(),
    );
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].title, "4 comment LinearB mới");
}

#[test]
fn disabled_kinds_stay_quiet_but_keep_the_baseline() {
    let mut off = cfg();
    off.linearb_new = false;
    let mut n = Notifier::default();
    n.on_linearb(&linearb(&[(1, &["a"])]), &off);
    assert!(n.on_linearb(&linearb(&[(1, &["a", "b"])]), &off).is_empty());
    // Turning it back on does not replay "b".
    assert!(n
        .on_linearb(&linearb(&[(1, &["a", "b"])]), &cfg())
        .is_empty());
}

#[test]
fn agent_finished_or_failed() {
    let mut n = Notifier::default();
    n.on_runs(&[run("r", "coding"), run("s", "coding")], &cfg());
    let out = n.on_runs(&[run("r", "awaiting_approval"), run("s", "failed")], &cfg());
    assert_eq!(out.len(), 2);
    assert_eq!(out[0].kind, NoticeKind::AgentDone);
    assert_eq!(out[0].title, "AI sửa xong, chờ bạn duyệt");
    assert_eq!(out[0].body, "MR !482");
    assert_eq!(
        out[0].meta.as_deref(),
        Some("!482 · 2 comment LinearB · 2 file đổi")
    );
    assert_eq!(out[0].target, NavTarget::focus("review", "run:r"));
    assert_eq!(out[1].kind, NoticeKind::AgentFailed);
    assert_eq!(out[1].title, "AI chưa sửa được");
    assert_eq!(out[1].body, "boom");
    // Same status again: nothing.
    assert!(n
        .on_runs(&[run("r", "awaiting_approval"), run("s", "failed")], &cfg())
        .is_empty());
}

fn watch(status: &str, done: bool) -> TagWatch {
    serde_json::from_value(json!({"component": "gw", "project": "bb/gw", "tag": "gw-v3.1.4", "pipeline": {"status": status, "rawStatus": status}, "done": done, "timedOut": false})).unwrap()
}

#[test]
fn failed_tag_pipeline() {
    let n = tag_notice(&watch("failed", true), &cfg()).unwrap();
    assert_eq!(n.title, "Pipeline gw-v3.1.4 lỗi");
    assert_eq!(n.kind, NoticeKind::PipelineFailed);
    assert_eq!(n.body, "gw · bb/gw");
    assert_eq!(n.target, NavTarget::focus("deploy", "gw"));
    assert!(tag_notice(&watch("failed", false), &cfg()).is_none());
    assert!(tag_notice(&watch("running", true), &cfg()).is_none());
}

#[test]
fn tag_pipeline_success_and_manual_stops_notify_with_their_own_toggles() {
    let done = tag_notice(&watch("success", true), &cfg()).unwrap();
    assert_eq!(done.title, "Pipeline gw-v3.1.4 chạy xong");
    let manual = tag_notice(&watch("manual", true), &cfg()).unwrap();
    assert_eq!(
        manual.title,
        "gw-v3.1.4 đang chờ bạn bấm chạy bước tiếp theo"
    );
    assert_eq!(manual.target, NavTarget::focus("deploy", "gw"));
    let off = NotifyConfig {
        tag_pipeline_success: false,
        tag_pipeline_manual: false,
        ..cfg()
    };
    assert!(tag_notice(&watch("success", true), &off).is_none());
    assert!(tag_notice(&watch("manual", true), &off).is_none());
    assert!(tag_notice(&watch("failed", true), &off).is_some());
}

fn t(s: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
}

#[test]
fn poll_ticks_detect_sleep_and_interval() {
    let tick = Duration::from_secs(30);
    let p = poll_tick(
        t("2026-12-07T10:00:00Z"),
        t("2026-12-07T09:55:00Z"),
        t("2026-12-07T10:00:30Z"),
        tick,
        10,
    );
    assert_eq!(
        p,
        PollTick {
            woke: false,
            due: false
        }
    );
    let p = poll_tick(
        t("2026-12-07T10:00:00Z"),
        t("2026-12-07T09:50:00Z"),
        t("2026-12-07T10:00:30Z"),
        tick,
        10,
    );
    assert!(p.due && !p.woke);
    let p = poll_tick(
        t("2026-12-07T10:00:00Z"),
        t("2026-12-07T09:59:00Z"),
        t("2026-12-07T11:00:00Z"),
        tick,
        10,
    );
    assert!(p.woke);
}

#[test]
fn tray_summary_and_entries() {
    let jira: JiraData = serde_json::from_value(json!({"issues": {
        "A-1": {"source": "jira", "key": "A-1", "title": "a", "status": "To Do", "statusCategory": "todo", "level": "standard", "updatedAt": "u", "url": "u", "dueDate": "2026-12-01"},
        "A-2": {"source": "jira", "key": "A-2", "title": "b", "status": "Done", "statusCategory": "done", "level": "standard", "updatedAt": "u", "url": "u", "dueDate": "2026-12-01"}
    }, "mine": ["A-1", "A-2"], "tree": []}))
    .expect("jira json");
    let mut board = BoardState {
        jira: SourceState::default(),
        gitlab: SourceState::default(),
        mr: SourceState::default(),
        linearb: SourceState::default(),
        sprint: SourceState::default(),
        deploy: SourceState::default(),
        cr: SourceState::default(),
        context: BoardContext {
            jql: String::new(),
            jira_host: String::new(),
            gitlab_host: String::new(),
        },
    };
    board.jira.data = Some(jira);
    board.mr.data = Some(lists(vec![mr(1, false), mr(2, true)]));
    board.mr.updated_at = Some("2026-12-07T10:00:00Z".into());
    board.linearb.data = Some(linearb(&[(1, &["a", "b"])]));
    board.linearb.updated_at = Some("2026-12-07T09:58:00Z".into());
    let runs = [run("r", "awaiting_approval"), run("s", "done")];
    let s = tray_summary(&board, &runs, NaiveDate::from_ymd_opt(2026, 12, 7).unwrap());
    assert_eq!(s.overdue, Some(1));
    assert_eq!(s.review_waiting, Some(1));
    assert_eq!(s.linearb, Some(2));
    assert_eq!(s.awaiting, vec![("r".to_string(), 482, 2)]);
    assert_eq!(s.synced_at.as_deref(), Some("2026-12-07T09:58:00Z"));
    let labels: Vec<String> = tray_entries(&s).into_iter().map(|e| e.label).collect();
    assert_eq!(
        labels,
        vec![
            "Diff chờ duyệt !482 · 2 comment",
            "MR cần bạn review (1)",
            "LinearB: 2 comment",
            "Quá hạn: 1 task"
        ]
    );
    assert_eq!(
        tray_tooltip(&s),
        "TG Dock · 1 diff chờ duyệt · 1 MR cần review · 2 comment LinearB"
    );
    assert_eq!(
        synced_label(s.synced_at.as_deref(), t("2026-12-07T10:00:30Z")),
        "đồng bộ 2 phút trước"
    );
    assert_eq!(
        synced_label(None, t("2026-12-07T10:00:30Z")),
        "chưa đồng bộ"
    );
}
