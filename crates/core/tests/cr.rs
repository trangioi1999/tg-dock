use std::collections::HashMap;

use serde_json::json;
use tg_dock_core::cr::{build_crs, cr_key, mentions_key, sprint_at, CrSourceMr, CrSprint, CrStage};

fn mr(
    iid: u64,
    project: &str,
    src: &str,
    dst: &str,
    state: &str,
    created: &str,
    merged: Option<&str>,
) -> CrSourceMr {
    CrSourceMr::from_raw(&json!({
        "iid": iid, "project_id": 1, "title": format!("MR {iid}"),
        "references": {"full": format!("{project}!{iid}")},
        "source_branch": src, "target_branch": dst, "state": state,
        "created_at": created, "updated_at": merged.unwrap_or(created), "merged_at": merged,
        "web_url": format!("https://gl/{project}/-/merge_requests/{iid}"),
        "author": {"username": if iid.is_multiple_of(2) { "an" } else { "binh" }}
    }))
}

fn sprints() -> Vec<CrSprint> {
    let s = |id: u64, name: &str, a: &str, b: &str| CrSprint {
        id,
        name: name.into(),
        state: "closed".into(),
        start_at: Some(a.into()),
        end_at: Some(b.into()),
    };
    vec![
        s(
            1,
            "Sprint 1",
            "2026-10-01T00:00:00.000Z",
            "2026-10-14T23:59:00.000Z",
        ),
        s(
            2,
            "Sprint 2",
            "2026-10-15T00:00:00.000Z",
            "2026-10-28T23:59:00.000Z",
        ),
        s(
            3,
            "Sprint 3",
            "2026-10-29T00:00:00.000Z",
            "2026-11-11T23:59:00.000Z",
        ),
    ]
}

#[test]
fn keys_from_cr_branches_and_whole_token_mentions() {
    assert_eq!(cr_key("cr/PAY-400").as_deref(), Some("PAY-400"));
    assert_eq!(cr_key("CR/pay-400-refund").as_deref(), Some("PAY-400"));
    assert_eq!(cr_key("cr/refund"), None);
    assert_eq!(cr_key("feature/PAY-400"), None);
    assert!(mentions_key("resolve/PAY-400-conflict", "PAY-400"));
    assert!(!mentions_key("resolve/PAY-4000", "PAY-400"));
    assert!(!mentions_key("XPAY-400", "PAY-400"));
}

#[test]
fn sprint_of_a_date() {
    assert_eq!(
        sprint_at(&sprints(), "2026-10-20T08:00:00Z").as_deref(),
        Some("Sprint 2")
    );
    assert_eq!(sprint_at(&sprints(), "2026-12-20T08:00:00Z"), None);
}

#[test]
fn a_cr_built_in_sprint_1_and_released_in_sprint_3() {
    let mrs = vec![
        mr(
            1,
            "bb/pay",
            "feature/PAY-401",
            "cr/PAY-400",
            "merged",
            "2026-10-02T09:00:00Z",
            Some("2026-10-05T09:00:00Z"),
        ),
        mr(
            2,
            "bb/pay",
            "feature/PAY-402",
            "cr/PAY-400",
            "merged",
            "2026-10-06T09:00:00Z",
            Some("2026-10-16T09:00:00Z"),
        ),
        mr(
            3,
            "bb/pay",
            "cr/PAY-400",
            "develop",
            "merged",
            "2026-10-17T09:00:00Z",
            Some("2026-10-18T09:00:00Z"),
        ),
        mr(
            4,
            "bb/pay",
            "resolve/PAY-400-conflict",
            "release/1.4",
            "merged",
            "2026-11-02T09:00:00Z",
            Some("2026-11-03T09:00:00Z"),
        ),
        // Another CR, only in develop.
        mr(
            5,
            "bb/pay",
            "cr/PAY-500",
            "develop",
            "merged",
            "2026-10-20T09:00:00Z",
            Some("2026-10-21T09:00:00Z"),
        ),
        mr(
            6,
            "bb/gw",
            "cr/PAY-500",
            "develop",
            "opened",
            "2026-10-22T09:00:00Z",
            None,
        ),
    ];
    let jira = HashMap::from([(
        "PAY-400".to_string(),
        ("Refunds".to_string(), "Done".to_string()),
    )]);
    let items = build_crs(&mrs, &sprints(), &jira);
    assert_eq!(
        items.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(),
        ["PAY-500", "PAY-400"]
    );

    let done = &items[1];
    assert_eq!(done.stage, CrStage::Released);
    assert_eq!(done.summary.as_deref(), Some("Refunds"));
    assert_eq!(done.started_sprint.as_deref(), Some("Sprint 1"));
    assert_eq!(done.work_sprints, ["Sprint 1", "Sprint 2"]);
    assert_eq!(done.develop_sprint.as_deref(), Some("Sprint 2"));
    assert_eq!(done.release_branch.as_deref(), Some("release/1.4"));
    assert_eq!(done.released_sprint.as_deref(), Some("Sprint 3"));
    assert_eq!(done.repos[0].merged_features, 2);
    assert_eq!(done.authors, ["an", "binh"]);

    // Two repos: one merged into develop, one still open → the CR is "develop open".
    let open = &items[0];
    assert_eq!(open.repos.len(), 2);
    assert_eq!(open.stage, CrStage::DevelopOpen);
    assert!(open.develop_at.is_none() && open.released_at.is_none());
}

#[test]
fn an_open_release_mr_means_waiting_for_release() {
    let mrs = vec![
        mr(
            1,
            "bb/pay",
            "cr/PAY-600",
            "develop",
            "merged",
            "2026-10-02T09:00:00Z",
            Some("2026-10-03T09:00:00Z"),
        ),
        mr(
            2,
            "bb/pay",
            "cr/PAY-600",
            "release/1.5",
            "opened",
            "2026-10-20T09:00:00Z",
            None,
        ),
    ];
    let items = build_crs(&mrs, &sprints(), &HashMap::new());
    assert_eq!(items[0].stage, CrStage::ReleaseOpen);
    assert_eq!(
        items[0].repos[0]
            .release
            .as_ref()
            .unwrap()
            .sprint
            .as_deref(),
        Some("Sprint 2")
    );
}

#[tokio::test]
async fn a_hidden_group_does_not_hide_the_other_groups() {
    use std::sync::Arc;
    use tg_dock_core::cr::{load_crs, CrLoadOptions};
    use tg_dock_core::gitlab::GitLabClient;
    use tg_dock_core::http::{FakeTransport, Http, HttpResponse, Method};
    use tokio_util::sync::CancellationToken;

    let t = Arc::new(
        FakeTransport::new()
            // A private group the user is not a member of: GitLab answers 404.
            .on(Method::Get, "/api/v4/groups/ocb/merge_requests", |_, _| HttpResponse {
                status: 404,
                headers: Default::default(),
                body: r#"{"message":"404 Group Not Found"}"#.into(),
            })
            .on(
                Method::Get,
                "/api/v4/groups/ocb%2Fbpa/merge_requests",
                |_, _| {
                    json!([{
                        "iid": 7, "project_id": 1, "title": "BB-1 feature",
                        "references": {"full": "ocb/bpa/mfe!7"},
                        "source_branch": "feature/BB-2", "target_branch": "cr/BB-1", "state": "opened",
                        "created_at": "2026-12-01T00:00:00Z", "updated_at": "2026-12-01T00:00:00Z",
                        "web_url": "https://gl/ocb/bpa/mfe/-/merge_requests/7", "author": {"username": "an"}
                    }])
                },
            ),
    );
    let client = GitLabClient::new(Http::new(t.clone()), "https://gl.test", "t");
    let groups = ["ocb".to_string(), "ocb/bpa".to_string()];
    let options = CrLoadOptions {
        group_ids: &groups,
        project_ids: &[],
        jira: None,
        board_id: None,
        jira_base_url: "",
        now: chrono::Utc::now(),
        history_days: 90,
    };
    let data = load_crs(&client, &options, &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(
        data.items
            .iter()
            .map(|c| c.key.as_str())
            .collect::<Vec<_>>(),
        ["BB-1"]
    );
    assert_eq!(data.gitlab_errors.len(), 1);
    assert_eq!(data.gitlab_errors[0].id, "ocb");
    let msg = &data.gitlab_errors[0].error.as_ref().unwrap().message;
    assert!(
        msg.contains("\"ocb\"") && msg.contains("thành viên"),
        "{msg}"
    );
}
