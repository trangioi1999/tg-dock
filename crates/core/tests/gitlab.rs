use std::sync::Arc;

use chrono::{TimeZone, Utc};
use serde_json::{json, Value};
use tg_dock_core::gitlab::client::encode_project;
use tg_dock_core::gitlab::dashboard::{load_dashboard, LinkOptions};
use tg_dock_core::gitlab::mapper::*;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn mr(id: u64, updated: &str, extra: Value) -> Value {
    let mut v = json!({
        "id": id, "iid": id * 10, "project_id": 5, "title": format!("MR {id}"),
        "source_branch": format!("feature/{id}"), "target_branch": "main", "updated_at": updated,
        "web_url": format!("https://gitlab.test/g/p/-/merge_requests/{}", id * 10),
        "references": {"full": format!("g/p!{}", id * 10)}
    });
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}

fn client(t: &Arc<FakeTransport>, base: &str, token: &str) -> GitLabClient {
    GitLabClient::new(Http::new(t.clone()), base, token)
}

fn text(status: u16, body: &str) -> HttpResponse {
    HttpResponse {
        status,
        headers: Default::default(),
        body: body.to_string(),
    }
}

#[test]
fn maps_pipeline_statuses() {
    assert_eq!(
        map_pipeline_status(Some("success")),
        PipelineStatus::Success
    );
    assert_eq!(
        map_pipeline_status(Some("waiting_for_resource")),
        PipelineStatus::Pending
    );
    assert_eq!(
        map_pipeline_status(Some("canceling")),
        PipelineStatus::Canceled
    );
    assert_eq!(map_pipeline_status(Some("manual")), PipelineStatus::Manual);
    assert_eq!(
        map_pipeline_status(Some("brand_new")),
        PipelineStatus::Unknown
    );
    assert_eq!(map_pipeline_status(None), PipelineStatus::Unknown);
}

#[test]
fn merges_assigned_and_created_lists_without_duplicates() {
    let assigned = [
        mr(1, "2026-10-28T01:00:00Z", json!({})),
        mr(2, "2026-10-28T03:00:00Z", json!({})),
    ];
    let created = [
        mr(2, "2026-10-28T03:00:00Z", json!({})),
        mr(3, "2026-10-27T00:00:00Z", json!({"work_in_progress": true})),
    ];
    let result =
        merge_merge_request_lists(&[(&created, MrRole::Author), (&assigned, MrRole::Assignee)]);
    let got: Vec<(u64, Vec<MrRole>)> = result.iter().map(|m| (m.id, m.roles.clone())).collect();
    assert_eq!(
        got,
        vec![
            (2, vec![MrRole::Author, MrRole::Assignee]),
            (1, vec![MrRole::Assignee]),
            (3, vec![MrRole::Author])
        ]
    );
    assert!(result[2].draft);
}

#[test]
fn builds_pipeline_list_links() {
    assert_eq!(
        project_pipelines_url("https://gitlab.test", "g/sub/p", &[]).as_deref(),
        Some("https://gitlab.test/g/sub/p/-/pipelines")
    );
    assert_eq!(
        project_pipelines_url("https://gitlab.test", "42", &[]),
        None
    );
    let p = map_pipeline(
        &json!({"id": 9, "status": "success", "web_url": "https://gitlab.test/g/p/-/pipelines/9"}),
    );
    assert_eq!(
        project_pipelines_url("https://gitlab.test", "42", &[p]).as_deref(),
        Some("https://gitlab.test/g/p/-/pipelines")
    );
}

#[test]
fn encodes_project_paths_as_one_segment() {
    assert_eq!(encode_project("group/sub/project"), "group%2Fsub%2Fproject");
    assert_eq!(encode_project("123"), "123");
}

#[test]
fn maps_branch_push_events_only() {
    let p = map_push_event(&json!({"project_id": 1, "created_at": "x", "push_data": {"ref": "main", "ref_type": "branch", "commit_count": 2, "commit_title": "t"}})).unwrap();
    assert_eq!((p.branch.as_str(), p.commit_count), ("main", 2));
    assert!(map_push_event(&json!({"project_id": 1, "created_at": "x", "push_data": {"ref": "v1", "ref_type": "tag", "commit_count": 0}})).is_none());
    assert!(map_push_event(&json!({"project_id": 1, "created_at": "x", "push_data": {"ref": "gone", "ref_type": "branch", "commit_count": 0}})).is_none());
    assert!(
        map_push_event(&json!({"project_id": 1, "created_at": "x", "push_data": null})).is_none()
    );
}

#[test]
fn maps_indexed_mrs() {
    let m = map_indexed_mr(
        &json!({"iid": 3, "project_id": 1, "title": "t", "source_branch": "a", "target_branch": "b", "updated_at": "u", "web_url": "w", "state": "weird", "blocking_discussions_resolved": false, "merged_at": null}),
    );
    assert_eq!(m.state, MrState::Opened);
    assert_eq!(m.reference, "!3");
    assert!(m.unresolved_threads);
    assert_eq!(m.merged_at, None);
}

#[test]
fn maps_review_threads() {
    let discussions = json!([
        {"id": "a", "notes": [{"id": 1, "body": "fix", "resolvable": true, "resolved": false, "created_at": "c", "author": {"username": "bot"}, "position": {"new_path": "x.rs", "new_line": null, "old_line": 4}}, {"id": 2, "body": "ok", "created_at": "c"}]},
        {"id": "b", "notes": [{"id": 3, "body": "done", "resolvable": true, "resolved": true, "created_at": "c"}]},
        {"id": "c", "notes": [{"id": 4, "body": "merged", "system": true, "resolvable": true, "created_at": "c"}]},
        {"id": "d", "notes": [{"id": 5, "body": "plain", "created_at": "c"}]},
        {"id": "e", "notes": []}
    ]);
    let threads = map_review_threads(discussions.as_array().unwrap());
    assert_eq!(threads.len(), 1);
    let t = &threads[0];
    assert_eq!(
        (
            t.id.as_str(),
            t.author.as_str(),
            t.path.as_deref(),
            t.line,
            t.replies,
            t.resolved
        ),
        ("a", "bot", Some("x.rs"), Some(4), 1, false)
    );
}

fn job(id: u64, stage: &str, status: &str, extra: Value) -> Value {
    let mut v = json!({"id": id, "name": format!("{stage}-job"), "stage": stage, "status": status, "pipeline": {"id": 7}});
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}

#[test]
fn orders_stages_by_run_order_and_keeps_latest_attempt() {
    let stages = map_stages(&[
        job(13, "build", "success", json!({"name": "build-job"})),
        job(10, "build", "failed", json!({"name": "build-job"})),
        job(14, "dev", "running", json!({})),
        job(11, "dev", "failed", json!({})),
        job(12, "uat", "created", json!({})),
    ]);
    let got: Vec<(String, PipelineStatus, Vec<u64>)> = stages
        .iter()
        .map(|s| {
            (
                s.name.clone(),
                s.status,
                s.jobs.iter().map(|j| j.id).collect(),
            )
        })
        .collect();
    assert_eq!(
        got,
        vec![
            ("build".into(), PipelineStatus::Success, vec![13]),
            ("dev".into(), PipelineStatus::Running, vec![14]),
            ("uat".into(), PipelineStatus::Pending, vec![12]),
        ]
    );
}

#[test]
fn offers_play_for_manual_and_retry_for_failed() {
    let waiting = map_stages(&[
        job(1, "build", "success", json!({})),
        job(2, "dev", "success", json!({})),
        job(3, "uat", "manual", json!({})),
    ]);
    assert_eq!(waiting[2].status, PipelineStatus::Manual);
    assert_eq!(waiting[2].jobs[0].action, Some(JobAction::Play));
    assert_eq!(waiting[1].jobs[0].action, None);
    let failed = map_stages(&[
        job(1, "build", "success", json!({})),
        job(2, "dev", "failed", json!({})),
        job(3, "uat", "created", json!({})),
    ]);
    assert_eq!(failed[1].status, PipelineStatus::Failed);
    assert_eq!(failed[1].jobs[0].action, Some(JobAction::Retry));
}

#[test]
fn allowed_failures_do_not_fail_a_stage() {
    let stages = map_stages(&[
        job(1, "test", "success", json!({"name": "unit"})),
        job(
            2,
            "test",
            "failed",
            json!({"name": "lint", "allow_failure": true}),
        ),
    ]);
    assert_eq!(stages[0].status, PipelineStatus::Success);
    assert_eq!(
        stages[0]
            .jobs
            .iter()
            .map(|j| j.name.as_str())
            .collect::<Vec<_>>(),
        vec!["lint", "unit"]
    );
}

#[tokio::test]
async fn loads_mrs_with_head_pipelines_and_project_pipelines() {
    let t = Arc::new(
        FakeTransport::new()
            .route(|u, _| u.path() == "/api/v4/merge_requests" && query(u, "scope").as_deref() == Some("assigned_to_me"), |_, _| json!([mr(1, "2026-10-28T01:00:00Z", json!({}))]))
            .route(|u, _| u.path() == "/api/v4/merge_requests" && query(u, "scope").as_deref() == Some("created_by_me"), |_, _| json!([mr(2, "2026-10-28T02:00:00Z", json!({}))]))
            .route(
                |u, _| u.path() == "/api/v4/projects/5/merge_requests/10",
                |_, _| mr(1, "", json!({"head_pipeline": {"id": 99, "status": "running", "web_url": "https://gitlab.test/g/p/-/pipelines/99"}})),
            )
            .route(|u, _| u.path() == "/api/v4/projects/5/merge_requests/20", |_, _| text(500, "boom"))
            .route(
                |u, _| u.path() == "/api/v4/projects/g%2Fp/pipelines",
                |_, _| json!([{"id": 99, "status": "success", "ref": "main", "sha": "abc", "web_url": "https://gitlab.test/g/p/-/pipelines/99", "updated_at": "2026-10-28T00:00:00Z"}]),
            ),
    );
    let c = client(&t, "https://gitlab.test", "glpat");
    let options = LinkOptions {
        group_ids: vec![],
        project_ids: vec!["g/p".into(), "missing/project".into()],
        now: None,
    };
    let data = load_dashboard(&c, &options, &CancellationToken::new(), None)
        .await
        .unwrap();

    assert!(t
        .calls()
        .iter()
        .all(|c| c.header("PRIVATE-TOKEN") == Some("glpat")));
    let list = t
        .call_urls()
        .into_iter()
        .find(|u| u.path() == "/api/v4/merge_requests")
        .unwrap();
    assert_eq!(query(&list, "state").as_deref(), Some("opened"));
    let got: Vec<(u64, Option<PipelineStatus>)> = data
        .merge_requests
        .iter()
        .map(|m| (m.id, m.pipeline.as_ref().map(|p| p.status)))
        .collect();
    // The detail call for !20 failed: shown without pipeline.
    assert_eq!(got, vec![(2, None), (1, Some(PipelineStatus::Running))]);
    assert_eq!(data.projects[0].project, "g/p");
    assert_eq!(
        data.projects[0].url.as_deref(),
        Some("https://gitlab.test/g/p/-/pipelines")
    );
    let p = &data.projects[0].pipelines[0];
    assert_eq!(
        (p.id, p.status, p.git_ref.as_str()),
        (99, PipelineStatus::Success, "main")
    );
    assert_eq!(data.projects[1].project, "missing/project");
    assert!(data.projects[1].pipelines.is_empty());
    assert_eq!(
        data.projects[1].error.as_ref().map(|e| e.kind),
        Some(UiErrorKind::NotFound)
    );
    assert_eq!(data.link_scope, LinkScope::Projects);
}

#[tokio::test]
async fn fails_the_whole_section_when_the_mr_list_is_unauthorized() {
    let t = Arc::new(FakeTransport::new().route(|_, _| true, |_, _| text(401, "{}")));
    let c = client(&t, "https://gitlab.test", "bad");
    let err = load_dashboard(&c, &LinkOptions::default(), &CancellationToken::new(), None)
        .await
        .unwrap_err();
    assert_eq!(err.status(), Some(401));
    assert_eq!(
        to_ui_error(&err, "GitLab", c.http().timeout()).kind,
        UiErrorKind::Auth
    );
}

#[tokio::test]
async fn indexes_group_mrs_with_pagination_and_loads_my_pushes() {
    let t = Arc::new(
        FakeTransport::new()
            .route(|u, _| u.path() == "/api/v4/merge_requests", |_, _| json!([]))
            .route(
                |u, _| u.path() == "/api/v4/groups/bb%2Fteam/merge_requests",
                |u, _| {
                    if query(u, "page").as_deref() == Some("1") {
                        Value::Array(
                            (0..100)
                                .map(|i| json!({"id": i, "iid": i, "project_id": 1, "title": "t", "source_branch": format!("f/BB-{i}"), "target_branch": "cr/BB-1", "updated_at": "2026-10-01T00:00:00Z", "web_url": "w", "state": "merged"}))
                                .collect(),
                        )
                    } else {
                        json!([{"id": 999, "iid": 999, "project_id": 1, "title": "t", "source_branch": "cr/BB-1", "target_branch": "develop", "updated_at": "2026-10-02T00:00:00Z", "web_url": "w", "state": "opened", "has_conflicts": true}])
                    }
                },
            )
            .route(
                |u, _| u.path() == "/api/v4/events",
                |_, _| json!([{"project_id": 1, "created_at": "2026-10-28T02:00:00Z", "push_data": {"ref": "f/BB-1", "ref_type": "branch", "commit_count": 1}}]),
            ),
    );
    let c = client(&t, "https://gl.test", "t");
    let options = LinkOptions {
        group_ids: vec!["bb/team".into()],
        project_ids: vec![],
        now: Some(Utc.with_ymd_and_hms(2026, 10, 28, 0, 0, 0).unwrap()),
    };
    let data = load_dashboard(&c, &options, &CancellationToken::new(), None)
        .await
        .unwrap();
    assert_eq!(data.link_scope, LinkScope::Group);
    assert_eq!(data.mr_index.len(), 101);
    assert_eq!(data.mr_index[100].state, MrState::Opened);
    assert!(data.mr_index[100].has_conflicts);
    assert_eq!(data.pushes.len(), 1);
    assert!(data.link_error.is_none());
    let events = t
        .call_urls()
        .into_iter()
        .find(|u| u.path() == "/api/v4/events")
        .unwrap();
    assert_eq!(query(&events, "after").as_deref(), Some("2026-08-29"));
    assert_eq!(query(&events, "action").as_deref(), Some("pushed"));
    let group = t
        .call_urls()
        .into_iter()
        .find(|u| u.path() == "/api/v4/groups/bb%2Fteam/merge_requests")
        .unwrap();
    assert_eq!(
        query(&group, "updated_after").as_deref(),
        Some("2026-08-29T00:00:00.000Z")
    );
}

#[tokio::test]
async fn indexes_several_groups_skipping_duplicates_and_keeping_groups_that_load() {
    fn imr(iid: u64, project: u64) -> Value {
        json!({"id": iid, "iid": iid, "project_id": project, "title": "t", "source_branch": format!("f/BB-{iid}"), "target_branch": "develop", "updated_at": "2026-10-01T00:00:00Z", "web_url": "w", "state": "opened"})
    }
    let t = Arc::new(
        FakeTransport::new()
            .route(
                |u, _| u.path() == "/api/v4/merge_requests",
                |_, _| json!([]),
            )
            .route(
                |u, _| u.path() == "/api/v4/groups/bb%2Fa/merge_requests",
                |_, _| json!([imr(1, 1), imr(2, 1)]),
            )
            // A subgroup of bb/a: !2 comes back again.
            .route(
                |u, _| u.path() == "/api/v4/groups/bb%2Fa%2Fsub/merge_requests",
                |_, _| json!([imr(2, 1), imr(3, 2)]),
            )
            .route(|u, _| u.path() == "/api/v4/events", |_, _| json!([])),
    );
    let c = client(&t, "https://gl.test", "t");
    let options = LinkOptions {
        group_ids: vec!["bb/a".into(), "bb/a/sub".into(), "missing".into()],
        project_ids: vec![],
        now: None,
    };
    let data = load_dashboard(&c, &options, &CancellationToken::new(), None)
        .await
        .unwrap();
    let ids: Vec<String> = data
        .mr_index
        .iter()
        .map(|m| format!("{}!{}", m.project_id, m.iid))
        .collect();
    assert_eq!(ids, vec!["1!1", "1!2", "2!3"]);
    assert_eq!(data.link_error.map(|e| e.kind), Some(UiErrorKind::NotFound));
}

#[tokio::test]
async fn keeps_the_rest_working_when_the_group_cannot_be_read() {
    let t = Arc::new(
        FakeTransport::new()
            .route(
                |u, _| u.path() == "/api/v4/merge_requests",
                |_, _| json!([]),
            )
            .route(|u, _| u.path() == "/api/v4/events", |_, _| json!([])),
    );
    let c = client(&t, "https://gl.test", "t");
    let options = LinkOptions {
        group_ids: vec!["missing".into()],
        project_ids: vec![],
        now: None,
    };
    let data = load_dashboard(&c, &options, &CancellationToken::new(), None)
        .await
        .unwrap();
    assert!(data.mr_index.is_empty());
    assert_eq!(data.link_error.map(|e| e.kind), Some(UiErrorKind::NotFound));
}

#[tokio::test]
async fn cancellation_stops_the_dashboard() {
    let t = Arc::new(FakeTransport::new().route(|_, _| true, |_, _| FakeReply::Hang));
    let c = client(&t, "https://gl.test", "t");
    let cancel = CancellationToken::new();
    let handle = {
        let cancel = cancel.clone();
        tokio::spawn(
            async move { load_dashboard(&c, &LinkOptions::default(), &cancel, None).await },
        )
    };
    cancel.cancel();
    assert!(handle.await.unwrap().unwrap_err().is_cancelled());
}

#[tokio::test]
async fn lists_projects_sorted_without_duplicates() {
    use tg_dock_core::options::list_projects;
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/api/v4/groups/a/projects", |_, _| json!([{"path_with_namespace": "a/z", "name": "Z"}, {"path_with_namespace": "a/b"}]))
            .on(Method::Get, "/api/v4/groups/a%2Fsub/projects", |_, _| json!([{"path_with_namespace": "a/b", "name": "B"}]))
            .on(Method::Get, "/api/v4/projects", |_, _| json!([{"path_with_namespace": "me/p", "name": "P"}])),
    );
    let c = client(&t, "https://gl.test", "t");
    let got = list_projects(&c, &["a".into(), "a/sub".into()], &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(
        got.iter()
            .map(|p| (p.path.as_str(), p.name.as_str()))
            .collect::<Vec<_>>(),
        vec![("a/b", "B"), ("a/z", "Z")]
    );
    let mine = list_projects(&c, &[], &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(mine[0].path, "me/p");
    assert_eq!(
        query(&t.call_urls().last().unwrap().clone(), "membership").as_deref(),
        Some("true")
    );
}

#[tokio::test]
async fn a_hidden_group_is_skipped_by_the_project_list_and_flagged_by_the_check() {
    use tg_dock_core::options::{check_sources, list_projects};
    // Requests no route answers (the group "ocb", the project "ocb/gone") get 404.
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/api/v4/groups/ocb/projects", |_, _| {
                HttpResponse {
                    status: 404,
                    headers: Default::default(),
                    body: "{}".into(),
                }
            })
            .on(
                Method::Get,
                "/api/v4/groups/ocb%2Fbpa/projects",
                |_, _| json!([{"path_with_namespace": "ocb/bpa/mfe", "name": "mfe"}]),
            )
            .on(
                Method::Get,
                "/api/v4/groups/ocb%2Fbpa",
                |_, _| json!({"id": 2, "full_path": "ocb/bpa"}),
            )
            .on(
                Method::Get,
                "/api/v4/projects/ocb%2Fbpa%2Fmfe",
                |_, _| json!({"id": 9}),
            ),
    );
    let c = client(&t, "https://gl.test", "t");
    let groups = ["ocb".to_string(), "ocb/bpa".to_string()];
    let got = list_projects(&c, &groups, &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(
        got.iter().map(|p| p.path.as_str()).collect::<Vec<_>>(),
        ["ocb/bpa/mfe"]
    );

    let checks = check_sources(
        &c,
        &groups,
        &["ocb/bpa/mfe".to_string(), "ocb/gone".to_string()],
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    let bad: Vec<(&str, bool)> = checks
        .iter()
        .filter(|s| s.error.is_some())
        .map(|s| (s.id.as_str(), s.group))
        .collect();
    assert_eq!(bad, [("ocb", true), ("ocb/gone", false)]);
    assert!(checks[0]
        .error
        .as_ref()
        .unwrap()
        .message
        .contains("thành viên"));
}
