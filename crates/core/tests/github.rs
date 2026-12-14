use std::sync::Arc;

use serde_json::{json, Value};
use tg_dock_core::config::{validate_patch, Config, GitHost};
use tg_dock_core::github::pr::*;
use tg_dock_core::github::{api_url, GitHubClient};
use tg_dock_core::http::*;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn client(t: &Arc<FakeTransport>) -> GitHubClient {
    GitHubClient::new(Http::new(t.clone()), "https://github.com", "ghp_test")
}

fn found(repo: &str, number: u64) -> Value {
    json!({"number": number, "repository_url": format!("https://api.github.com/repos/{repo}")})
}

fn pull(repo: &str, repo_id: u64, number: u64, updated: &str) -> Value {
    json!({
        "id": repo_id * 1000 + number, "number": number, "title": format!("PR {number}"),
        "state": "open", "draft": false, "updated_at": updated,
        "html_url": format!("https://github.com/{repo}/pull/{number}"),
        "user": {"login": "lan", "avatar_url": "https://a/lan.png"},
        "requested_reviewers": [{"login": "me"}],
        "head": {"ref": format!("feature/{number}"), "sha": format!("sha{number}")},
        "base": {"ref": "main", "repo": {"id": repo_id, "full_name": repo}},
        "comments": 2, "review_comments": 1, "changed_files": 3, "additions": 10, "deletions": 4
    })
}

#[test]
fn api_url_for_github_com_and_enterprise() {
    assert_eq!(api_url("https://github.com"), "https://api.github.com");
    assert_eq!(api_url("https://github.com/"), "https://api.github.com");
    assert_eq!(api_url("https://git.acme.vn"), "https://git.acme.vn/api/v3");
}

#[test]
fn list_query_limits_to_watched_repos_and_drafts() {
    let repos = vec!["acme/web".to_string(), "acme/api".to_string()];
    assert_eq!(
        list_query("review-requested:@me", &repos, false),
        "is:pr is:open archived:false review-requested:@me draft:false repo:acme/web repo:acme/api"
    );
    assert_eq!(
        list_query("author:@me", &[], true),
        "is:pr is:open archived:false author:@me"
    );
}

#[test]
fn maps_a_pull_request_like_a_merge_request() {
    let mr = map_pull(
        &pull("acme/web", 7, 128, "2026-12-01T00:00:00Z"),
        vec![MrRole::Reviewer],
    );
    assert_eq!(mr.source, GitLabSource::Github);
    assert_eq!(mr.reference, "acme/web#128");
    assert_eq!((mr.project_id, mr.iid), (7, 128));
    assert_eq!(mr.source_branch, "feature/128");
    assert_eq!(mr.target_branch, "main");
    assert_eq!(mr.head_sha, "sha128");
    assert_eq!(mr.state, "opened");
    assert_eq!(mr.user_notes_count, 3);
    assert_eq!(mr.author.unwrap().username, "lan");
    assert_eq!(mr.reviewers[0].username, "me");
    assert_eq!(
        mr.changes,
        Some(DiffStat {
            files: 3,
            additions: 10,
            deletions: 4
        })
    );
    let merged = map_pull(
        &json!({"state": "closed", "merged_at": "2026-12-02T00:00:00Z"}),
        vec![],
    );
    assert_eq!(merged.state, "merged");
}

#[test]
fn checks_become_one_pipeline_status() {
    let runs = |items: Value| json!({ "check_runs": items });
    let st = |v: Value| map_checks(&runs(v), "https://github.com/a/b/pull/1").map(|p| p.status);
    assert_eq!(st(json!([])), None);
    assert_eq!(
        st(
            json!([{"status":"completed","conclusion":"success"},{"status":"completed","conclusion":"skipped"}])
        ),
        Some(PipelineStatus::Success)
    );
    assert_eq!(
        st(json!([{"status":"completed","conclusion":"success"},{"status":"in_progress"}])),
        Some(PipelineStatus::Running)
    );
    assert_eq!(
        st(json!([{"status":"completed","conclusion":"failure"},{"status":"queued"}])),
        Some(PipelineStatus::Failed)
    );
    assert_eq!(
        st(json!([{"status":"queued"}])),
        Some(PipelineStatus::Pending)
    );
    let p = map_checks(
        &runs(json!([{"status":"completed","conclusion":"success"},{"status":"queued"}])),
        "https://github.com/a/b/pull/1",
    )
    .unwrap();
    assert_eq!(p.raw_status, "1/2 checks done");
    assert_eq!(
        p.url.as_deref(),
        Some("https://github.com/a/b/pull/1/checks")
    );
}

#[test]
fn latest_review_of_each_person_counts() {
    let r = |login: &str, state: &str| json!({"user": {"login": login}, "state": state});
    let reviews = [
        r("me", "APPROVED"),
        r("huy", "CHANGES_REQUESTED"),
        r("huy", "APPROVED"),
        r("lan", "APPROVED"),
        r("lan", "COMMENTED"),
        r("mai", "APPROVED"),
        r("mai", "DISMISSED"),
    ];
    let (approvals, mine) = map_reviews(&reviews, "me");
    let who: Vec<String> = approvals
        .approved_by
        .into_iter()
        .map(|u| u.username)
        .collect();
    assert_eq!(who, vec!["me", "huy", "lan"]);
    assert!(mine);
    assert!(!map_reviews(&reviews, "quang").1);
}

#[test]
fn merges_search_results_with_every_role() {
    let created = [found("acme/web", 1)];
    let assigned = [found("acme/web", 1), found("acme/api", 1)];
    let review = [found("acme/api", 1), found("acme/web", 2)];
    let got = merge_found(&[
        (&created, MrRole::Author),
        (&assigned, MrRole::Assignee),
        (&review, MrRole::Reviewer),
    ]);
    assert_eq!(
        got,
        vec![
            (
                "acme/web".to_string(),
                1,
                vec![MrRole::Author, MrRole::Assignee]
            ),
            (
                "acme/api".to_string(),
                1,
                vec![MrRole::Assignee, MrRole::Reviewer]
            ),
            ("acme/web".to_string(), 2, vec![MrRole::Reviewer]),
        ]
    );
}

#[test]
fn discussions_group_review_threads_and_tag_their_ids() {
    let user = json!({"login": "lan"});
    let issue =
        [json!({"id": 1, "user": user, "body": "hi", "created_at": "2026-12-01T01:00:00Z"})];
    let reviews = [
        json!({"id": 5, "user": user, "body": "", "submitted_at": "2026-12-01T02:00:00Z"}),
        json!({"id": 6, "user": user, "body": "Looks good", "submitted_at": "2026-12-01T00:30:00Z"}),
    ];
    let thread = [
        json!({"id": 10, "user": user, "body": "why?", "path": "a.rs", "line": 4, "created_at": "2026-12-01T03:00:00Z"}),
        json!({"id": 11, "in_reply_to_id": 10, "user": {"login": "me"}, "body": "because", "created_at": "2026-12-01T04:00:00Z"}),
    ];
    let d = map_discussions(&issue, &reviews, &thread);
    let ids: Vec<&str> = d.iter().map(|x| x.id.as_str()).collect();
    assert_eq!(ids, vec!["v6", "i1", "r10"]);
    assert_eq!(d[2].path.as_deref(), Some("a.rs"));
    assert_eq!(d[2].line, Some(4));
    assert_eq!(d[2].notes.len(), 2);
    assert_eq!(d[2].notes[1].author.username, "me");
}

#[test]
fn files_without_a_patch_are_too_large() {
    let f = map_file(
        &json!({"filename": "img.png", "status": "added", "additions": 0, "deletions": 0}),
    );
    assert!(f.new_file && !f.too_large);
    let f = map_file(
        &json!({"filename": "big.json", "status": "modified", "additions": 9000, "deletions": 1}),
    );
    assert!(f.too_large);
    let f = map_file(
        &json!({"filename": "b.rs", "previous_filename": "a.rs", "status": "renamed", "patch": "@@ -1 +1 @@\n-a\n+b", "additions": 1, "deletions": 1}),
    );
    assert!(f.renamed_file);
    assert_eq!(f.old_path, "a.rs");
    assert_eq!(f.diff, "@@ -1 +1 @@\n-a\n+b");
}

#[tokio::test]
async fn loads_three_lists_with_reviews_and_checks() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/user",
                |_, _| json!({"login": "me", "name": "Me Dev"}),
            )
            .on(Method::Get, "/search/issues", |u, _| {
                let q = query(u, "q").unwrap();
                assert!(q.contains("repo:acme/web"), "{q}");
                if q.contains("review-requested:@me") {
                    json!({"items": [found("acme/web", 128)]})
                } else if q.contains("author:@me") && !q.contains("-author") {
                    json!({"items": [found("acme/web", 5)]})
                } else {
                    json!({"items": []})
                }
            })
            .on(Method::Get, "/repos/acme/web/pulls/128", |_, _| {
                pull("acme/web", 7, 128, "2026-12-02T00:00:00Z")
            })
            .on(Method::Get, "/repos/acme/web/pulls/5", |_, _| {
                let mut p = pull("acme/web", 7, 5, "2026-12-01T00:00:00Z");
                p["user"] = json!({"login": "me"});
                p
            })
            .on(
                Method::Get,
                "/repos/acme/web/pulls/128/reviews",
                |_, _| json!([{"user": {"login": "huy"}, "state": "APPROVED"}]),
            )
            .on(Method::Get, "/repos/acme/web/pulls/5/reviews", |_, _| {
                json!([])
            })
            .on(
                Method::Get,
                "/repos/acme/web/commits/sha128/check-runs",
                |_, _| json!({"check_runs": [{"status": "in_progress"}]}),
            )
            .on(
                Method::Get,
                "/repos/acme/web/commits/sha5/check-runs",
                |_, _| json!({"check_runs": []}),
            ),
    );
    let lists = load_pull_requests(
        &client(&t),
        &["acme/web".to_string()],
        false,
        &CancellationToken::new(),
        None,
    )
    .await
    .unwrap();
    assert_eq!(lists.me, "me");
    assert_eq!(lists.me_user.unwrap().name, "Me Dev");
    assert_eq!(lists.review.len(), 1);
    assert_eq!(lists.review[0].reference, "acme/web#128");
    assert_eq!(lists.review[0].approvals.approved_by[0].username, "huy");
    assert_eq!(
        lists.review[0].pipeline.as_ref().map(|p| p.status),
        Some(PipelineStatus::Running)
    );
    assert_eq!(lists.created.len(), 1);
    assert_eq!(lists.created[0].iid, 5);
    assert!(lists.created[0].pipeline.is_none());
    let auth = t.calls()[0].header("authorization").unwrap().to_string();
    assert_eq!(auth, "Bearer ghp_test");
}

#[tokio::test]
async fn approve_posts_a_review_at_the_seen_commit() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/repositories/7",
                |_, _| json!({"full_name": "acme/web"}),
            )
            .on(
                Method::Post,
                "/repos/acme/web/pulls/128/reviews",
                |_, _| json!({"id": 1}),
            ),
    );
    approve(&client(&t), 7, 128, "sha128", Some(" ok "))
        .await
        .unwrap();
    let call = t.calls().into_iter().last().unwrap();
    let body: Value = serde_json::from_str(call.body.as_deref().unwrap()).unwrap();
    assert_eq!(
        body,
        json!({"event": "APPROVE", "commit_id": "sha128", "body": "ok"})
    );
}

#[test]
fn config_reads_and_validates_the_git_host() {
    let c = Config::from_value(&json!({
        "gitHost": "github",
        "github": {"baseUrl": "https://github.com/", "repos": ["acme/web", "bad repo", "acme/web"], "includeDrafts": true}
    }));
    assert_eq!(c.git_host, GitHost::Github);
    assert_eq!(c.github.base_url, "https://github.com");
    assert_eq!(c.github.repos, vec!["acme/web"]);
    assert!(c.github.include_drafts);
    let d = Config::default();
    assert_eq!(d.git_host, GitHost::Gitlab);
    assert_eq!(d.github.base_url, "https://github.com");

    let ok = validate_patch(&json!({"gitHost": "github", "github.repos": [" acme/api/ ", ""]}));
    assert!(ok.errors.is_empty(), "{:?}", ok.errors);
    assert_eq!(ok.values["github.repos"], json!(["acme/api"]));
    let bad = validate_patch(&json!({"gitHost": "bitbucket", "github.repos": ["nope"]}));
    assert_eq!(bad.errors.len(), 2);
}

#[test]
fn browse_query_by_state_who_and_number() {
    let q = |state: &str, who: &str, search: &str| MrQuery {
        state: state.into(),
        who: who.into(),
        search: search.into(),
        page: 1,
    };
    assert_eq!(
        browse_query(&q("merged", "everyone", ""), &[]),
        "is:pr is:merged involves:@me"
    );
    assert_eq!(
        browse_query(&q("closed", "mine", "login"), &["acme/web".into()]),
        "is:pr is:closed is:unmerged author:@me login repo:acme/web"
    );
    assert_eq!(
        browse_query(&q("all", "reviewed", "#12"), &[]),
        "is:pr reviewed-by:@me 12"
    );
}
