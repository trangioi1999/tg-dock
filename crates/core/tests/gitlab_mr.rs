use std::sync::Arc;

use serde_json::{json, Value};
use tg_dock_core::gitlab::mr::*;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn mr(project: u64, iid: u64, updated: &str) -> Value {
    json!({
        "id": project * 1000 + iid, "iid": iid, "project_id": project, "title": format!("MR {iid}"),
        "source_branch": format!("f/{iid}"), "target_branch": "develop", "updated_at": updated,
        "web_url": format!("https://gl.test/g/p/-/merge_requests/{iid}"), "sha": format!("sha{iid}"),
        "author": {"username": "huy", "name": "Quang Huy"},
        "reviewers": [{"username": "me", "name": "Me"}]
    })
}

fn approvals(users: &[&str]) -> Value {
    json!({
        "approved_by": users.iter().map(|u| json!({"user": {"username": u, "name": u}})).collect::<Vec<_>>(),
        "approvals_required": 2, "approvals_left": 2 - users.len()
    })
}

fn client(t: &Arc<FakeTransport>) -> GitLabClient {
    GitLabClient::new(Http::new(t.clone()), "https://gl.test", "t")
}

fn text(status: u16, body: &str) -> HttpResponse {
    HttpResponse {
        status,
        headers: Default::default(),
        body: body.to_string(),
    }
}

fn scope(u: &url::Url) -> Option<String> {
    query(u, "scope")
}

#[test]
fn merges_by_project_and_iid_and_picks_one_tab() {
    let a = mr(1, 1, "2026-10-01T00:00:00Z");
    // Same iid in another project is another MR.
    let b = mr(2, 1, "2026-10-03T00:00:00Z");
    let c = mr(1, 2, "2026-10-02T00:00:00Z");
    let review = [a.clone(), b.clone()];
    let assigned = [a.clone(), c.clone()];
    let created = [c.clone()];
    let items = merge_lists(&[
        (&created, MrRole::Author),
        (&assigned, MrRole::Assignee),
        (&review, MrRole::Reviewer),
    ]);
    let got: Vec<(u64, u64, Vec<MrRole>)> = items
        .iter()
        .map(|m| (m.project_id, m.iid, m.roles.clone()))
        .collect();
    assert_eq!(
        got,
        vec![
            (2, 1, vec![MrRole::Reviewer]),
            (1, 2, vec![MrRole::Author, MrRole::Assignee]),
            (1, 1, vec![MrRole::Assignee, MrRole::Reviewer]),
        ]
    );
    let lists = split_tabs(items, "me");
    assert_eq!(
        lists
            .review
            .iter()
            .map(|m| (m.project_id, m.iid))
            .collect::<Vec<_>>(),
        vec![(2, 1), (1, 1)]
    );
    assert_eq!(
        lists.assigned.iter().map(|m| m.iid).collect::<Vec<_>>(),
        vec![2]
    );
    assert!(lists.created.is_empty());
}

#[test]
fn review_tab_puts_unapproved_first_then_newest() {
    let raw = [
        mr(1, 1, "2026-10-04T00:00:00Z"),
        mr(1, 2, "2026-10-03T00:00:00Z"),
        mr(1, 3, "2026-10-02T00:00:00Z"),
        mr(1, 4, "2026-10-01T00:00:00Z"),
    ];
    let mut items = merge_lists(&[(&raw, MrRole::Reviewer)]);
    items[0].approved_by_me = true; // !1
    items[2].approved_by_me = true; // !3
    let lists = split_tabs(items, "me");
    assert_eq!(
        lists.review.iter().map(|m| m.iid).collect::<Vec<_>>(),
        vec![2, 4, 1, 3]
    );
}

#[test]
fn maps_approvals() {
    let a = map_approvals(&approvals(&["me", "lan"]));
    assert_eq!(
        a.approved_by
            .iter()
            .map(|u| u.username.as_str())
            .collect::<Vec<_>>(),
        vec!["me", "lan"]
    );
    assert_eq!((a.required, a.left), (Some(2), Some(0)));
    // GitLab Free has no rule counts.
    let free = map_approvals(&json!({"approved_by": []}));
    assert_eq!((free.required, free.left), (None, None));
}

#[tokio::test]
async fn loads_three_lists_with_approvals_and_survives_an_approval_error() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/user",
                |_, _| json!({"username": "me", "name": "Trần Giỏi", "avatar_url": "https://gl.test/a.png"}),
            )
            .route(
                |u, _| {
                    u.path() == "/api/v4/merge_requests"
                        && scope(u).as_deref() == Some("all")
                        && query(u, "reviewer_username").as_deref() == Some("me")
                },
                |_, _| {
                    json!([
                        mr(1, 1, "2026-10-04T00:00:00Z"),
                        mr(1, 2, "2026-10-03T00:00:00Z")
                    ])
                },
            )
            .route(
                |u, _| {
                    u.path() == "/api/v4/merge_requests"
                        && scope(u).as_deref() == Some("assigned_to_me")
                },
                |_, _| {
                    json!([
                        mr(1, 2, "2026-10-03T00:00:00Z"),
                        mr(1, 3, "2026-10-02T00:00:00Z")
                    ])
                },
            )
            .route(
                |u, _| {
                    u.path() == "/api/v4/merge_requests"
                        && scope(u).as_deref() == Some("created_by_me")
                },
                |_, _| json!([mr(1, 4, "2026-10-01T00:00:00Z")]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/1/approvals",
                |_, _| approvals(&["me"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/2/approvals",
                |_, _| approvals(&[]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/3/approvals",
                |_, _| text(500, "boom"),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/4/approvals",
                |_, _| approvals(&["lan"]),
            ),
    );
    let lists = load_merge_requests(&client(&t), &CancellationToken::new(), None)
        .await
        .unwrap();
    assert_eq!(lists.me, "me");
    let me = lists.me_user.as_ref().unwrap();
    assert_eq!(
        (me.name.as_str(), me.avatar_url.as_deref()),
        ("Trần Giỏi", Some("https://gl.test/a.png"))
    );
    // !2 is both reviewer and assignee: it only shows in the review tab, before the approved !1.
    assert_eq!(
        lists.review.iter().map(|m| m.iid).collect::<Vec<_>>(),
        vec![2, 1]
    );
    assert!(lists.review[1].approved_by_me);
    assert_eq!(
        lists.assigned.iter().map(|m| m.iid).collect::<Vec<_>>(),
        vec![3]
    );
    assert_eq!(lists.assigned[0].approvals, Approvals::default());
    assert_eq!(lists.created[0].approvals.approved_by[0].username, "lan");
    assert!(!lists.created[0].approved_by_me);
}

#[test]
fn comments_by_others_skip_system_notes_and_mine() {
    let notes = json!([
        {"id": 9, "body": "approved this merge request", "system": true, "author": {"username": "lan", "name": "Lan"}},
        {"id": 8, "body": "done", "system": false, "author": {"username": "me", "name": "Me"}},
        {"id": 7, "body": "why?", "system": false, "author": {"username": "lan", "name": "Lan"}}
    ]);
    let got = comments_by_others(notes.as_array().unwrap(), "me");
    assert_eq!(got.len(), 1);
    assert_eq!((got[0].id, got[0].author.username.as_str()), (7, "lan"));
}

#[tokio::test]
async fn reads_comments_only_on_my_mrs_that_have_some() {
    let with_notes = |iid: u64, n: u32| {
        let mut v = mr(1, iid, "2026-10-01T00:00:00Z");
        v["user_notes_count"] = json!(n);
        v
    };
    let (a, b, c) = (with_notes(1, 3), with_notes(2, 3), with_notes(3, 0));
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/api/v4/user", |_, _| json!({"username": "me"}))
            .route(
                |u, _| u.path() == "/api/v4/merge_requests" && scope(u).as_deref() == Some("all"),
                move |_, _| json!([a.clone()]),
            )
            .route(
                |u, _| u.path() == "/api/v4/merge_requests" && scope(u).as_deref() == Some("assigned_to_me"),
                |_, _| json!([]),
            )
            .route(
                |u, _| u.path() == "/api/v4/merge_requests" && scope(u).as_deref() == Some("created_by_me"),
                move |_, _| json!([b.clone(), c.clone()]),
            )
            .route(|u, _| u.path().ends_with("/approvals"), |_, _| approvals(&[]))
            .on(Method::Get, "/api/v4/projects/1/merge_requests/2/notes", |u, _| {
                assert_eq!(query(u, "sort").as_deref(), Some("desc"));
                json!([{"id": 5, "system": false, "author": {"username": "lan", "name": "Lan"}}])
            }),
    );
    let lists = load_merge_requests(&client(&t), &CancellationToken::new(), None)
        .await
        .unwrap();
    // !1 I only review and !3 has no comments: neither asks for notes.
    let notes: Vec<String> = t
        .call_urls()
        .iter()
        .map(|u| u.path().to_string())
        .filter(|p| p.ends_with("/notes"))
        .collect();
    assert_eq!(notes, vec!["/api/v4/projects/1/merge_requests/2/notes"]);
    let created: Vec<(u64, usize)> = lists
        .created
        .iter()
        .map(|m| (m.iid, m.recent_comments.len()))
        .collect();
    assert_eq!(created, vec![(2, 1), (3, 0)]);
    assert_eq!(lists.created[0].user_notes_count, 3);
}

fn detail_routes(diffs_404: bool) -> FakeTransport {
    let t = FakeTransport::new()
        .on(Method::Get, "/api/v4/projects/1/merge_requests/7", |_, _| {
            let mut v = mr(1, 7, "2026-10-01T00:00:00Z");
            v["description"] = json!("Fix BB-1");
            v["assignees"] = json!([{"username": "me"}]);
            v["head_pipeline"] = json!({"id": 1, "status": "success"});
            v["squash"] = json!(true);
            v["squash_on_merge"] = json!(false);
            v["force_remove_source_branch"] = json!(false);
            v["should_remove_source_branch"] = json!(true);
            v
        })
        .on(Method::Get, "/api/v4/projects/1/merge_requests/7/approvals", |_, _| approvals(&[]))
        .on(Method::Get, "/api/v4/projects/1/merge_requests/7/commits", |_, _| {
            json!([
                {"id": "abcdef1234567890", "short_id": "abcdef12", "title": "BB-1 fix", "author_name": "Me", "authored_date": "2026-10-01T00:00:00Z", "web_url": "https://g/c/abcdef1"},
                {"id": "1234567890abcdef", "title": "first", "author_name": "Lan", "created_at": "2026-09-30T00:00:00Z", "web_url": "https://g/c/1234567"}
            ])
        })
        .on(Method::Get, "/api/v4/projects/1/merge_requests/7/discussions", |_, _| {
            json!([
                {"id": "d1", "notes": [{"id": 1, "body": "why?", "resolvable": true, "resolved": false, "created_at": "c", "author": {"username": "lan"}, "position": {"new_path": "a.rs", "new_line": 3}}, {"id": 2, "body": "because", "created_at": "c2", "author": {"username": "me"}}]},
                {"id": "d2", "notes": [{"id": 3, "body": "approved this merge request", "system": true, "created_at": "c"}]},
                {"id": "d3", "notes": [{"id": 4, "body": "ok", "resolvable": true, "resolved": true, "created_at": "c", "author": {"username": "lan"}}]}
            ])
        });
    let files = json!([
        {"old_path": "a.rs", "new_path": "a.rs", "diff": "@@ -1 +1,2 @@\n-a\n+b\n+c\n", "new_file": false},
        {"old_path": "big.json", "new_path": "big.json", "diff": "", "too_large": true}
    ]);
    if diffs_404 {
        t.on(
            Method::Get,
            "/api/v4/projects/1/merge_requests/7/changes",
            move |_, _| json!({"changes": files.clone()}),
        )
    } else {
        t.on(
            Method::Get,
            "/api/v4/projects/1/merge_requests/7/diffs",
            move |_, _| files.clone(),
        )
    }
}

async fn check_detail(t: FakeTransport) {
    let t = Arc::new(t);
    let d = load_mr_detail(&client(&t), 1, 7, "me", &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(d.description, "Fix BB-1");
    assert_eq!(d.mr.roles, vec![MrRole::Assignee, MrRole::Reviewer]);
    assert_eq!(
        d.mr.pipeline.as_ref().map(|p| p.status),
        Some(PipelineStatus::Success)
    );
    assert_eq!(d.mr.head_sha, "sha7");
    // The MR's own merge options: squash_on_merge wins over squash (a project that never squashes).
    assert!(!d.mr.squash);
    assert!(d.mr.remove_source_branch);
    assert_eq!(
        d.mr.changes,
        Some(DiffStat {
            files: 2,
            additions: 2,
            deletions: 1
        })
    );
    assert_eq!(d.files[0].additions, 2);
    assert!(d.files[1].too_large);
    assert!(!d.files_truncated);
    assert_eq!(d.discussions.len(), 2);
    assert_eq!(d.discussions[0].notes.len(), 2);
    assert_eq!(
        (d.discussions[0].path.as_deref(), d.discussions[0].line),
        (Some("a.rs"), Some(3))
    );
    assert_eq!(d.mr.unresolved_threads, 1);
    let commits: Vec<(&str, &str, &str)> = d
        .commits
        .iter()
        .map(|c| {
            (
                c.short_id.as_str(),
                c.title.as_str(),
                c.authored_at.as_str(),
            )
        })
        .collect();
    assert_eq!(
        commits,
        vec![
            ("abcdef12", "BB-1 fix", "2026-10-01T00:00:00Z"),
            ("12345678", "first", "2026-09-30T00:00:00Z")
        ]
    );
}

#[tokio::test]
async fn loads_detail_from_diffs() {
    check_detail(detail_routes(false)).await;
}

#[tokio::test]
async fn falls_back_to_changes_on_old_gitlab() {
    check_detail(detail_routes(true)).await;
}

#[tokio::test]
async fn approve_posts_the_comment_first_and_sends_the_sha() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Post,
                "/api/v4/projects/1/merge_requests/7/discussions",
                |_, _| json!({"id": "x"}),
            )
            .on(
                Method::Post,
                "/api/v4/projects/1/merge_requests/7/approve",
                |_, _| json!({}),
            ),
    );
    approve(&client(&t), 1, 7, "abc", Some("  LGTM "))
        .await
        .unwrap();
    let calls = t.calls();
    assert!(calls[0].url.ends_with("/discussions"));
    assert_eq!(calls[0].body.as_deref(), Some(r#"{"body":"LGTM"}"#));
    assert!(calls[1].url.ends_with("/approve"));
    assert_eq!(calls[1].body.as_deref(), Some(r#"{"sha":"abc"}"#));

    approve(&client(&t), 1, 7, "abc", Some("   "))
        .await
        .unwrap();
    assert_eq!(t.calls().len(), 3);
}

#[tokio::test]
async fn a_moved_head_is_reported_as_a_conflict() {
    let t = Arc::new(FakeTransport::new().on(
        Method::Post,
        "/api/v4/projects/1/merge_requests/7/approve",
        |_, _| {
            text(
                409,
                r#"{"message":"SHA does not match HEAD of source branch"}"#,
            )
        },
    ));
    let c = client(&t);
    let err = approve(&c, 1, 7, "old", None).await.unwrap_err();
    let ui = mr_ui_error(&err, &c);
    assert_eq!(ui.kind, UiErrorKind::Conflict);
    assert_eq!(ui.message, CONFLICT_MESSAGE);
    // Writes are never retried.
    assert_eq!(t.calls().len(), 1);
}

#[tokio::test]
async fn forbidden_approve_says_so() {
    let t = Arc::new(FakeTransport::new().on(
        Method::Post,
        "/api/v4/projects/1/merge_requests/7/approve",
        |_, _| text(403, "{}"),
    ));
    let c = client(&t);
    let ui = mr_ui_error(&approve(&c, 1, 7, "s", None).await.unwrap_err(), &c);
    assert_eq!(ui.kind, UiErrorKind::Forbidden);
    assert!(ui.message.starts_with("Bạn không có quyền"));
}

#[tokio::test]
async fn merge_puts_the_sha_and_options() {
    let t = Arc::new(FakeTransport::new().on(
        Method::Put,
        "/api/v4/projects/1/merge_requests/7/merge",
        |_, _| json!({"state": "merged"}),
    ));
    client(&t).merge(1, 7, "abc", true, false).await.unwrap();
    let calls = t.calls();
    assert_eq!(calls.len(), 1);
    let body: Value = serde_json::from_str(calls[0].body.as_deref().unwrap()).unwrap();
    assert_eq!(
        body,
        json!({"sha": "abc", "squash": true, "should_remove_source_branch": false})
    );
}

#[tokio::test]
async fn merge_refusals_say_why() {
    for (status, kind, starts) in [
        (405, UiErrorKind::Conflict, "GitLab won't merge it yet"),
        (406, UiErrorKind::Conflict, "The branch has conflicts"),
        (409, UiErrorKind::Conflict, CONFLICT_MESSAGE),
    ] {
        let t = Arc::new(FakeTransport::new().on(
            Method::Put,
            "/api/v4/projects/1/merge_requests/7/merge",
            move |_, _| text(status, r#"{"message":"no"}"#),
        ));
        let c = client(&t);
        let ui = merge_ui_error(&c.merge(1, 7, "s", false, true).await.unwrap_err(), &c);
        assert_eq!(ui.kind, kind, "status {status}");
        assert!(
            ui.message.starts_with(starts),
            "status {status}: {}",
            ui.message
        );
        // Writes are never retried.
        assert_eq!(t.calls().len(), 1);
    }
}

#[test]
fn caps_huge_diffs() {
    let f = map_file(&json!({"old_path": "a", "new_path": "a", "diff": "+x\n".repeat(200_000)}));
    assert!(f.too_large);
    assert!(f.diff.is_empty());
    assert_eq!(f.additions, 200_000);
}

#[tokio::test]
async fn all_mrs_search_the_settings_groups_and_skip_a_hidden_one() {
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/api/v4/groups/web/merge_requests", |u, _| {
                assert_eq!(query(u, "state").as_deref(), Some("merged"));
                assert_eq!(query(u, "scope").as_deref(), Some("all"));
                assert_eq!(query(u, "search").as_deref(), Some("BB-1"));
                let mut a = mr(1, 1, "2026-10-01T00:00:00Z");
                a["state"] = json!("merged");
                a["merged_at"] = json!("2026-10-01T00:00:00Z");
                a["merged_by"] = json!({"username": "lan", "name": "Lan"});
                json!([a, mr(1, 2, "2026-10-03T00:00:00Z")])
            })
            .on(
                Method::Get,
                "/api/v4/projects/web%2Fapp/merge_requests",
                |_, _| {
                    json!([
                        mr(1, 2, "2026-10-03T00:00:00Z"),
                        mr(2, 5, "2026-10-02T00:00:00Z")
                    ])
                },
            ),
    );
    let q = MrQuery {
        state: "merged".into(),
        who: "everyone".into(),
        search: " BB-1 ".into(),
        page: 1,
    };
    let r = search_merge_requests(
        &client(&t),
        "me",
        &q,
        &["web".into(), "hidden".into()],
        &["web/app".into()],
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    let got: Vec<(u64, u64)> = r.items.iter().map(|m| (m.project_id, m.iid)).collect();
    assert_eq!(got, vec![(1, 2), (2, 5), (1, 1)]);
    let merged = r.items.iter().find(|m| m.iid == 1).unwrap();
    assert_eq!(merged.state, "merged");
    assert_eq!(
        merged.merged_by.as_ref().map(|u| u.name.as_str()),
        Some("Lan")
    );
    assert_eq!(merged.roles, vec![MrRole::Reviewer]);
    assert!(!r.more);
    assert_eq!(r.skipped.len(), 1);
    assert_eq!(r.skipped[0].id, "hidden");
    assert!(r.skipped[0].error.as_ref().unwrap().message.contains("404"));
}

#[tokio::test]
async fn my_mrs_and_an_iid_go_to_the_global_list() {
    let t = Arc::new(
        FakeTransport::new().on(Method::Get, "/api/v4/merge_requests", |u, _| {
            assert_eq!(query(u, "scope").as_deref(), Some("created_by_me"));
            assert_eq!(query(u, "state").as_deref(), Some("all"));
            assert_eq!(query(u, "iids[]").as_deref(), Some("12"));
            assert_eq!(query(u, "page").as_deref(), Some("2"));
            json!([mr(1, 12, "2026-10-01T00:00:00Z")])
        }),
    );
    let q = MrQuery {
        state: "all".into(),
        who: "mine".into(),
        search: "!12".into(),
        page: 2,
    };
    let r = search_merge_requests(
        &client(&t),
        "me",
        &q,
        &["web".into()],
        &[],
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    assert_eq!(r.items.len(), 1);
    // Every source failing is an error, not an empty list.
    let t = Arc::new(FakeTransport::new());
    let q = MrQuery {
        state: "all".into(),
        who: "everyone".into(),
        search: String::new(),
        page: 1,
    };
    assert!(search_merge_requests(
        &client(&t),
        "me",
        &q,
        &["web".into()],
        &[],
        &CancellationToken::new()
    )
    .await
    .is_err());
}

#[test]
fn reads_the_mrs_own_merge_options() {
    let mut raw = mr(1, 3, "2026-10-01T00:00:00Z");
    assert!(!map_mr(&raw).squash && !map_mr(&raw).remove_source_branch);
    raw["squash"] = json!(true);
    raw["force_remove_source_branch"] = json!(true);
    let m = map_mr(&raw);
    assert!(m.squash && m.remove_source_branch);
}

fn map_mr(raw: &Value) -> MergeRequestItem {
    tg_dock_core::gitlab::mapper::map_merge_request(raw, vec![])
}
