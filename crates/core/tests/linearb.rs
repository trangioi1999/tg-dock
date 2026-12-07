use std::sync::Arc;

use serde_json::{json, Value};
use tg_dock_core::gitlab::linearb::*;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn mr(iid: u64, updated: &str) -> Value {
    json!({"id": iid, "iid": iid, "project_id": 1, "title": "t", "source_branch": "f", "target_branch": "develop", "updated_at": updated, "web_url": "w", "references": {"full": format!("g/p!{iid}")}})
}

fn thread(id: &str, author: &str, resolved: bool) -> Value {
    json!({"id": id, "notes": [{"id": 1, "body": "Consider renaming", "resolvable": true, "resolved": resolved, "created_at": "c", "author": {"username": author}, "position": {"new_path": "src/a.ts", "new_line": 12}}]})
}

#[test]
fn keeps_open_threads_of_the_bot_only() {
    let raw = [
        thread("a", "LinearB", false),
        thread("b", "linearb", true),
        thread("c", "lan", false),
    ];
    let threads = bot_threads(&raw, "@linearb");
    assert_eq!(
        threads.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
        vec!["a"]
    );
    assert_eq!(
        (threads[0].path.as_deref(), threads[0].line),
        (Some("src/a.ts"), Some(12))
    );
}

#[tokio::test]
async fn one_failing_mr_does_not_block_the_others() {
    let t = Arc::new(
        FakeTransport::new()
            .route(
                |u, _| {
                    u.path() == "/api/v4/merge_requests"
                        && query(u, "scope").as_deref() == Some("assigned_to_me")
                },
                |_, _| json!([mr(1, "2026-10-03T00:00:00Z"), mr(2, "2026-10-02T00:00:00Z")]),
            )
            .route(
                |u, _| {
                    u.path() == "/api/v4/merge_requests"
                        && query(u, "scope").as_deref() == Some("created_by_me")
                },
                |_, _| {
                    json!([
                        mr(2, "2026-10-02T00:00:00Z"),
                        mr(3, "2026-10-01T00:00:00Z"),
                        mr(4, "2026-09-01T00:00:00Z")
                    ])
                },
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/1/discussions",
                |_, _| json!([thread("x", "linearb", false), thread("y", "linearb", false)]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/2/discussions",
                |_, _| HttpResponse {
                    status: 500,
                    headers: Default::default(),
                    body: "boom".into(),
                },
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/3/discussions",
                |_, _| json!([thread("z", "lan", false)]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/1/merge_requests/4/discussions",
                |_, _| json!([thread("w", "linearb", false)]),
            ),
    );
    let c = GitLabClient::new(Http::new(t.clone()), "https://gl.test", "t");
    let data = load_linearb(&c, "LinearB", &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(data.bot, "linearb");
    let got: Vec<(u64, usize, bool)> = data
        .items
        .iter()
        .map(|i| (i.mr.iid, i.threads.len(), i.error.is_some()))
        .collect();
    // !3 has no bot thread and is left out.
    assert_eq!(got, vec![(1, 2, false), (2, 0, true), (4, 1, false)]);
    assert_eq!(data.items[0].mr.linearb_open, 2);
    assert_eq!(
        data.items[1].mr.roles,
        vec![MrRole::Author, MrRole::Assignee]
    );
}
