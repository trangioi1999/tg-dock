use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tg_dock_core::config::DeployComponentConfig;
use tg_dock_core::gitlab::deploy::*;
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::*;
use tg_dock_core::models::*;
use tokio_util::sync::CancellationToken;

fn tags(names: &[&str]) -> Value {
    Value::Array(names.iter().map(|n| json!({"name": n, "commit": {"id": format!("tag-{n}"), "created_at": "2026-10-26T00:00:00Z"}})).collect())
}

fn branch(name: &str, sha: &str) -> Value {
    json!({"name": name, "commit": {"id": format!("{sha}0000"), "short_id": sha, "title": "Merge cr/BB-10 into develop", "committed_date": "2026-10-28T00:00:00Z"}})
}

fn component(name: &str, project: &str, prefix: &str) -> DeployComponentConfig {
    DeployComponentConfig {
        name: name.into(),
        project: project.into(),
        tag_prefix: prefix.into(),
        icon: None,
        color: None,
    }
}

fn host() -> DeployComponentConfig {
    component("host", "bb/host", "host-v")
}

fn client(t: &Arc<FakeTransport>) -> GitLabClient {
    GitLabClient::new(Http::new(t.clone()), "https://gl.test", "t")
}

fn none() -> CancellationToken {
    CancellationToken::new()
}

fn status(code: u16) -> HttpResponse {
    HttpResponse {
        status: code,
        headers: Default::default(),
        body: "{}".into(),
    }
}

fn job(id: u64, stage: &str, status: &str, extra: Value) -> Value {
    let mut v = json!({"id": id, "name": format!("{stage}-job"), "stage": stage, "status": status, "pipeline": {"id": 7}});
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}

#[tokio::test]
async fn loads_latest_tag_its_pipeline_and_branch_heads() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/tags",
                |_, _| tags(&["host-v0.2.2", "host-v0.2.10", "host-v0.2.9"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/branches/develop",
                |_, _| branch("develop", "a1c9e2f"),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/pipelines",
                |_, _| json!([{"id": 1, "status": "success", "web_url": "w"}]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/compare",
                |_, _| json!({"commits": [{}, {}, {}]}),
            ),
    );
    let data = load_deploy(
        &client(&t),
        &[host()],
        &["develop".into(), "master".into()],
        &none(),
    )
    .await
    .unwrap();
    let c = &data.components[0];
    assert_eq!(c.latest_tag.as_deref(), Some("host-v0.2.10"));
    assert_eq!(c.latest_version, Some([0, 2, 10]));
    assert_eq!(c.latest_at.as_deref(), Some("2026-10-26T00:00:00Z"));
    assert_eq!(
        c.pipeline.as_ref().map(|p| p.status),
        Some(PipelineStatus::Success)
    );
    assert_eq!(c.branches[0].short_sha.as_deref(), Some("a1c9e2f"));
    assert_eq!(
        c.branches[1],
        DeployBranch {
            name: "master".into(),
            missing: Some(true),
            ..Default::default()
        }
    );
    assert_eq!(
        c.ahead,
        vec![BranchAhead {
            branch: "develop".into(),
            commits: 3
        }]
    );
    assert_eq!(
        (
            c.group.as_str(),
            c.icon.is_empty(),
            c.color.starts_with('#')
        ),
        ("bb", false, true)
    );
    assert!(c.error.is_none());

    let urls = t.call_urls();
    let tag_call = urls
        .iter()
        .find(|u| u.path().ends_with("/repository/tags"))
        .unwrap();
    assert_eq!(query(tag_call, "search").as_deref(), Some("^host-v"));
    let pipelines = urls
        .iter()
        .find(|u| u.path().ends_with("/pipelines"))
        .unwrap();
    assert_eq!(query(pipelines, "ref").as_deref(), Some("host-v0.2.10"));
    let compare = urls
        .iter()
        .find(|u| u.path().ends_with("/compare"))
        .unwrap();
    assert_eq!(
        (
            query(compare, "from").as_deref(),
            query(compare, "to").as_deref(),
            query(compare, "straight").as_deref()
        ),
        (Some("host-v0.2.10"), Some("develop"), Some("true"))
    );
}

#[tokio::test]
async fn ahead_is_zero_on_the_tag_commit_capped_and_one_without_tags() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/tags",
                |_, _| json!([{"name": "host-v1.0.0", "commit": {"id": "same0000"}}]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/branches/develop",
                |_, _| branch("develop", "same"),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/branches/master",
                |_, _| branch("master", "other"),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/pipelines",
                |_, _| json!([]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/compare",
                |_, _| json!({"commits": vec![json!({}); 150]}),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fnew/repository/tags",
                |_, _| json!([]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fnew/repository/branches/develop",
                |_, _| branch("develop", "n"),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fnew/repository/branches/master",
                |_, _| status(404),
            ),
    );
    let comps = [host(), component("new", "bb/new", "new-v")];
    let data = load_deploy(
        &client(&t),
        &comps,
        &["develop".into(), "master".into()],
        &none(),
    )
    .await
    .unwrap();
    assert_eq!(
        data.components[0].ahead,
        vec![
            BranchAhead {
                branch: "develop".into(),
                commits: 0
            },
            BranchAhead {
                branch: "master".into(),
                commits: AHEAD_CAP
            }
        ]
    );
    assert_eq!(
        data.components[1].ahead,
        vec![BranchAhead {
            branch: "develop".into(),
            commits: 1
        }]
    );
    assert_eq!(data.components[1].latest_tag, None);
    // Only master needed a compare.
    assert_eq!(
        t.call_urls()
            .iter()
            .filter(|u| u.path().ends_with("/compare"))
            .count(),
        1
    );
}

#[tokio::test]
async fn a_failing_component_keeps_its_row() {
    let t = Arc::new(
        FakeTransport::new().route(|u, _| u.path().contains("bb%2Fhost"), |_, _| status(403)),
    );
    let data = load_deploy(&client(&t), &[host()], &["develop".into()], &none())
        .await
        .unwrap();
    let c = &data.components[0];
    assert_eq!(
        c.error.as_ref().map(|e| e.kind),
        Some(UiErrorKind::Forbidden)
    );
    assert_eq!(
        c.branches,
        vec![DeployBranch {
            name: "develop".into(),
            ..Default::default()
        }]
    );
}

#[tokio::test]
async fn loads_stages_and_still_shows_the_row_when_jobs_cannot_be_read() {
    let routes = |jobs_ok: bool| {
        Arc::new(
            FakeTransport::new()
                .on(
                    Method::Get,
                    "/api/v4/projects/bb%2Fhost/repository/tags",
                    |_, _| json!([{"name": "host-v0.2.4"}]),
                )
                .on(
                    Method::Get,
                    "/api/v4/projects/bb%2Fhost/repository/branches/develop",
                    |_, _| json!({"name": "develop", "commit": {"id": "abc"}}),
                )
                .on(
                    Method::Get,
                    "/api/v4/projects/bb%2Fhost/pipelines",
                    |_, _| json!([{"id": 7, "status": "manual"}]),
                )
                .on(
                    Method::Get,
                    "/api/v4/projects/bb%2Fhost/pipelines/7/jobs",
                    move |_, _| {
                        if jobs_ok {
                            FakeReply::from(json!([
                                job(1, "build", "success", json!({})),
                                job(2, "dev", "success", json!({})),
                                job(3, "uat", "manual", json!({}))
                            ]))
                        } else {
                            FakeReply::from(status(403))
                        }
                    },
                )
                .on(
                    Method::Get,
                    "/api/v4/projects/bb%2Fhost/repository/compare",
                    |_, _| json!({"commits": []}),
                ),
        )
    };
    let ok = routes(true);
    let data = load_deploy(&client(&ok), &[host()], &["develop".into()], &none())
        .await
        .unwrap();
    let names: Vec<String> = data.components[0]
        .stages
        .as_ref()
        .unwrap()
        .iter()
        .map(|s| s.name.clone())
        .collect();
    assert_eq!(names, vec!["build", "dev", "uat"]);
    let jobs_call = ok
        .call_urls()
        .into_iter()
        .find(|u| u.path().ends_with("/jobs"))
        .unwrap();
    assert_eq!(
        query(&jobs_call, "include_retried").as_deref(),
        Some("true")
    );

    let broken = routes(false);
    let data = load_deploy(&client(&broken), &[host()], &["develop".into()], &none())
        .await
        .unwrap();
    let c = &data.components[0];
    assert_eq!(
        c.pipeline.as_ref().map(|p| p.status),
        Some(PipelineStatus::Manual)
    );
    assert!(c.stages.is_none());
    assert!(c.error.is_none());
}

/// GitLab with a tag list and branch head that tests can change, recording created tags.
struct Fake {
    tags: Arc<Mutex<Vec<&'static str>>>,
    head: Arc<Mutex<&'static str>>,
    posted: Arc<Mutex<Vec<Value>>>,
    transport: Arc<FakeTransport>,
}

fn fake() -> Fake {
    let tags = Arc::new(Mutex::new(vec!["host-v0.2.2"]));
    let head = Arc::new(Mutex::new("a1c9e2f"));
    let posted = Arc::new(Mutex::new(Vec::new()));
    let (t2, h2, p2) = (tags.clone(), head.clone(), posted.clone());
    let transport = Arc::new(FakeTransport::new().route(
        |_, _| true,
        move |u, r| {
            let path = u.path().to_string();
            if r.method == Method::Post {
                p2.lock()
                    .unwrap()
                    .push(serde_json::from_str::<Value>(r.body.as_deref().unwrap()).unwrap());
                return FakeReply::from(HttpResponse::json(201, &json!({"name": "x"})));
            }
            if path.contains("bb%2Fgone") {
                return FakeReply::from(status(404));
            }
            if path.ends_with("/repository/tags") {
                let prefix = query(u, "search")
                    .unwrap()
                    .trim_start_matches('^')
                    .to_string();
                // Only host's tags change during a test; other components keep <prefix>0.2.2.
                let names: Vec<String> = if prefix == "host-v" {
                    t2.lock().unwrap().iter().map(|t| t.to_string()).collect()
                } else {
                    vec![format!("{prefix}0.2.2")]
                };
                return FakeReply::from(Value::Array(
                    names
                        .iter()
                        .map(|n| json!({"name": n, "commit": {"id": "tagsha"}}))
                        .collect(),
                ));
            }
            if path.ends_with("/compare") {
                return FakeReply::from(json!({"commits": [{}]}));
            }
            let sha = *h2.lock().unwrap();
            FakeReply::from(branch("develop", sha))
        },
    ));
    Fake {
        tags,
        head,
        posted,
        transport,
    }
}

#[tokio::test]
async fn plans_from_gitlab_and_refuses_when_a_newer_tag_appeared() {
    let f = fake();
    let c = client(&f.transport);
    let plan = plan_tag(&c, &host(), "develop", Bump::Patch, &none())
        .await
        .unwrap();
    assert_eq!(
        (
            plan.tag_name.as_str(),
            plan.previous_tag.as_deref(),
            plan.sha.as_str(),
            plan.short_sha.as_str()
        ),
        ("host-v0.2.3", Some("host-v0.2.2"), "a1c9e2f0000", "a1c9e2f")
    );

    create_planned_tag(&c, &plan).await.unwrap();
    assert_eq!(
        *f.posted.lock().unwrap(),
        vec![
            json!({"tag_name": "host-v0.2.3", "ref": "a1c9e2f0000", "message": "Deploy host-v0.2.3 from develop"})
        ]
    );

    f.tags.lock().unwrap().push("host-v0.2.3");
    let err = create_planned_tag(&c, &plan).await.unwrap_err();
    assert!(
        err.to_string()
            .starts_with("Tag mới nhất vừa đổi thành host-v0.2.3"),
        "{err}"
    );
    assert_eq!(err.to_ui(&c, "bb/host").kind, UiErrorKind::Conflict);
    assert_eq!(f.posted.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn refuses_when_the_branch_moved() {
    let f = fake();
    let c = client(&f.transport);
    let plan = plan_tag(&c, &host(), "develop", Bump::Minor, &none())
        .await
        .unwrap();
    assert_eq!(plan.tag_name, "host-v0.3.0");
    *f.head.lock().unwrap() = "bbbbbbb";
    let err = create_planned_tag(&c, &plan).await.unwrap_err();
    assert!(
        err.to_string()
            .starts_with("Nhánh develop vừa có commit mới"),
        "{err}"
    );
    assert!(f.posted.lock().unwrap().is_empty());
}

#[tokio::test]
async fn batch_skips_with_reasons_and_one_failure_does_not_block_the_others() {
    let f = fake();
    let c = client(&f.transport);
    let comps = [
        host(),
        component("pay", "bb/pay", "pay-v"),
        component("gone", "bb/gone", "gone-v"),
    ];
    let plan = plan_batch(&c, &comps, "develop", Bump::Patch, &none())
        .await
        .unwrap();
    assert_eq!(
        plan.items
            .iter()
            .map(|p| p.tag_name.as_str())
            .collect::<Vec<_>>(),
        vec!["host-v0.2.3", "pay-v0.2.3"]
    );
    assert_eq!(plan.skipped.len(), 1);
    assert_eq!(plan.skipped[0].component, "gone");
    assert!(plan.skipped[0]
        .reason
        .contains("Không tìm thấy nhánh develop"));

    // Someone tags host meanwhile: host is refused, pay still goes through.
    f.tags.lock().unwrap().push("host-v0.2.3");
    let results = create_batch(&c, &plan).await;
    assert_eq!(
        results
            .iter()
            .map(|r| (r.component.as_str(), r.ok))
            .collect::<Vec<_>>(),
        vec![("host", false), ("pay", true)]
    );
    assert_eq!(
        results[0].error.as_ref().map(|e| e.kind),
        Some(UiErrorKind::Conflict)
    );
    assert_eq!(f.posted.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn batch_still_tags_components_with_nothing_new() {
    // A redeploy for changed dependencies: same commit, next version.
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/tags",
                |_, _| json!([{"name": "host-v1.0.0", "commit": {"id": "same0000"}}]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/branches/develop",
                |_, _| branch("develop", "same"),
            ),
    );
    let plan = plan_batch(&client(&t), &[host()], "develop", Bump::Patch, &none())
        .await
        .unwrap();
    assert!(plan.skipped.is_empty());
    assert_eq!(plan.items[0].tag_name, "host-v1.0.1");
}

fn job_gitlab(job_status: &'static str, job_pipeline: u64) -> Arc<FakeTransport> {
    Arc::new(FakeTransport::new().route(
        |_, _| true,
        move |u, r| {
            let path = u.path();
            if r.method == Method::Post {
                return FakeReply::from(json!({"id": 3, "status": "pending"}));
            }
            if path == "/api/v4/projects/bb%2Fhost/repository/tags" {
                return FakeReply::from(json!([{"name": "host-v0.2.4"}, {"name": "host-v0.2.3"}]));
            }
            if path.ends_with("/pipelines") {
                return FakeReply::from(if query(u, "ref").as_deref() == Some("host-v0.2.4") { json!([{"id": 7, "status": "manual"}]) } else { json!([]) });
            }
            if path.ends_with("/jobs/3") {
                return FakeReply::from(job(3, "uat", job_status, json!({"pipeline": {"id": job_pipeline}, "commit": {"short_id": "a1c9e2f", "title": "Merge"}})));
            }
            FakeReply::from(status(404))
        },
    ))
}

fn posts(t: &FakeTransport) -> Vec<String> {
    t.calls()
        .iter()
        .filter(|c| c.method == Method::Post)
        .map(|c| url::Url::parse(&c.url).unwrap().path().to_string())
        .collect()
}

#[tokio::test]
async fn plays_a_manual_job_of_the_latest_tag_pipeline() {
    let t = job_gitlab("manual", 7);
    let c = client(&t);
    let plan = plan_job(&c, &host(), 3, JobAction::Play, &none())
        .await
        .unwrap();
    assert_eq!(
        (
            plan.tag.as_str(),
            plan.job_name.as_str(),
            plan.stage.as_str(),
            plan.short_sha.as_deref()
        ),
        ("host-v0.2.4", "uat-job", "uat", Some("a1c9e2f"))
    );
    run_planned_job(&c, &plan).await.unwrap();
    assert_eq!(posts(&t), vec!["/api/v4/projects/bb%2Fhost/jobs/3/play"]);
}

#[tokio::test]
async fn retries_a_failed_job() {
    let t = job_gitlab("failed", 7);
    let c = client(&t);
    run_planned_job(
        &c,
        &plan_job(&c, &host(), 3, JobAction::Retry, &none())
            .await
            .unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(posts(&t), vec!["/api/v4/projects/bb%2Fhost/jobs/3/retry"]);
}

#[tokio::test]
async fn refuses_a_job_of_another_pipeline_or_in_the_wrong_state() {
    let msg = |t: Arc<FakeTransport>, action| async move {
        plan_job(&client(&t), &host(), 3, action, &none())
            .await
            .unwrap_err()
            .to_string()
    };
    assert!(msg(job_gitlab("manual", 6), JobAction::Play)
        .await
        .contains("không thuộc pipeline mới nhất"));
    assert!(msg(job_gitlab("running", 7), JobAction::Play)
        .await
        .contains("đang ở trạng thái \"running\""));
    assert!(msg(job_gitlab("manual", 7), JobAction::Retry)
        .await
        .contains("không chạy lại được"));
}

#[tokio::test]
async fn refuses_jobs_without_any_tag() {
    let t = Arc::new(FakeTransport::new().on(
        Method::Get,
        "/api/v4/projects/bb%2Fhost/repository/tags",
        |_, _| json!([]),
    ));
    let err = plan_job(&client(&t), &host(), 3, JobAction::Play, &none())
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "host chưa có tag nào.");
}

#[test]
fn defaults_icon_color_and_group() {
    assert_eq!(default_icon("host"), default_icon("host"));
    assert!(default_color("host").starts_with('#'));
    assert_eq!(group_of("bb/team/host"), "bb/team");
    assert_eq!(group_of("42"), "");
}

#[tokio::test]
async fn bare_number_tags_are_read_without_a_search() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/repository/tags",
                |_, _| tags(&["1.2.9", "1.2.10", "host-v9.0.0"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fhost/pipelines",
                |_, _| json!([]),
            ),
    );
    let data = load_deploy(
        &client(&t),
        &[component("host", "bb/host", "")],
        &[],
        &none(),
    )
    .await
    .unwrap();
    assert_eq!(data.components[0].latest_tag.as_deref(), Some("1.2.10"));
    let url = &t.call_urls()[0];
    assert!(!url.query_pairs().any(|(k, _)| k == "search"), "{url}");
}

#[tokio::test]
async fn detects_tag_prefixes_per_project() {
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fpay/repository/tags",
                |_, _| tags(&["pay-v1.2.9", "pay-v1.2.10", "nightly"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fbare/repository/tags",
                |_, _| tags(&["2.0.0", "1.9.0"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fnew/repository/tags",
                |_, _| tags(&[]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Fgone/repository/tags",
                |_, _| status(404),
            ),
    );
    let projects: Vec<String> = ["bb/pay", "bb/bare", "bb/new", "bb/gone"]
        .map(String::from)
        .to_vec();
    let g = detect_tag_prefixes(&client(&t), &projects, &none()).await;
    assert_eq!(g.len(), 4);
    assert_eq!(
        (g[0].prefix.as_deref(), g[0].latest.as_deref()),
        (Some("pay-v"), Some("pay-v1.2.10"))
    );
    assert_eq!(
        (g[1].prefix.as_deref(), g[1].latest.as_deref()),
        (Some(""), Some("2.0.0"))
    );
    assert_eq!(
        (g[2].prefix.as_deref(), g[2].error.as_deref()),
        (None, None)
    );
    assert_eq!(g[3].project, "bb/gone");
    assert!(g[3].error.is_some());
}

#[tokio::test]
async fn detects_every_prefix_of_a_shared_repo() {
    let t = Arc::new(FakeTransport::new().on(
        Method::Get,
        "/api/v4/projects/ocb%2Fmfe/repository/tags",
        |_, _| {
            tags(&[
                "editor-v0.5.3",
                "host-v1.2.1",
                "host-v1.2.0",
                "editor-v0.5.10",
            ])
        },
    ));
    let g = detect_tag_prefixes(&client(&t), &["ocb/mfe".to_string()], &none()).await;
    let found: Vec<(&str, &str, u32)> = g[0]
        .prefixes
        .iter()
        .map(|f| (f.prefix.as_str(), f.latest.as_str(), f.count))
        .collect();
    assert_eq!(
        found,
        [
            ("editor-v", "editor-v0.5.10", 2),
            ("host-v", "host-v1.2.1", 2)
        ]
    );
    assert_eq!(g[0].prefix.as_deref(), Some("editor-v"));
}

/// host-v0.2.3 (an older tag) has pipeline 5, whose uat job 3 ran fine.
fn old_tag_gitlab(job_status: &'static str, job_pipeline: u64) -> Arc<FakeTransport> {
    Arc::new(FakeTransport::new().route(
        |_, _| true,
        move |u, r| {
            let path = u.path();
            if r.method == Method::Post {
                return FakeReply::from(json!({"id": 9, "status": "pending"}));
            }
            if path == "/api/v4/projects/bb%2Fhost/repository/tags" {
                return FakeReply::from(tags(&[
                    "host-v0.2.3",
                    "host-v0.2.10",
                    "other-1.0.0",
                    "host-v0.2.4",
                ]));
            }
            if path.ends_with("/pipelines") {
                return FakeReply::from(if query(u, "ref").as_deref() == Some("host-v0.2.3") {
                    json!([{"id": 5, "status": "success"}])
                } else {
                    json!([])
                });
            }
            if path.ends_with("/pipelines/5/jobs") {
                return FakeReply::from(json!([
                    job(2, "build", "success", json!({"pipeline": {"id": 5}})),
                    job(3, "uat", job_status, json!({"pipeline": {"id": 5}})),
                    job(4, "prod", "created", json!({"pipeline": {"id": 5}})),
                ]));
            }
            if path.ends_with("/jobs/3") {
                return FakeReply::from(job(
                    3,
                    "uat",
                    job_status,
                    json!({"pipeline": {"id": job_pipeline}}),
                ));
            }
            FakeReply::from(status(404))
        },
    ))
}

#[tokio::test]
async fn lists_version_tags_highest_first() {
    let t = old_tag_gitlab("success", 5);
    let list = version_tag_list(&client(&t), &host(), &none())
        .await
        .unwrap();
    let names: Vec<&str> = list.iter().map(|t| t.tag.as_str()).collect();
    assert_eq!(names, ["host-v0.2.10", "host-v0.2.4", "host-v0.2.3"]);
    assert_eq!(list[0].at.as_deref(), Some("2026-10-26T00:00:00Z"));
}

#[tokio::test]
async fn redeploys_a_finished_job_of_an_older_tag() {
    let t = old_tag_gitlab("success", 5);
    let c = client(&t);
    let stages = redeploy_stages(&c, &host(), "host-v0.2.3", &none())
        .await
        .unwrap()
        .unwrap();
    let actions: Vec<Option<JobAction>> = stages
        .iter()
        .flat_map(|s| s.jobs.iter().map(|j| j.action))
        .collect();
    assert_eq!(
        actions,
        [Some(JobAction::Retry), Some(JobAction::Retry), None]
    );

    let plan = plan_redeploy(&c, &host(), "host-v0.2.3", 3, &none())
        .await
        .unwrap();
    assert!(plan.redeploy);
    assert_eq!(
        (plan.tag.as_str(), plan.action),
        ("host-v0.2.3", JobAction::Retry)
    );
    run_planned_job(&c, &plan).await.unwrap();
    assert_eq!(posts(&t), vec!["/api/v4/projects/bb%2Fhost/jobs/3/retry"]);
}

#[tokio::test]
async fn refuses_a_redeploy_of_a_foreign_tag_another_pipeline_or_a_running_job() {
    let msg = |t: Arc<FakeTransport>, tag: &'static str| async move {
        plan_redeploy(&client(&t), &host(), tag, 3, &none())
            .await
            .unwrap_err()
            .to_string()
    };
    assert!(msg(old_tag_gitlab("success", 5), "other-1.0.0")
        .await
        .contains("không phải tag version"));
    assert!(msg(old_tag_gitlab("success", 6), "host-v0.2.3")
        .await
        .contains("không thuộc pipeline mới nhất"));
    assert!(msg(old_tag_gitlab("running", 5), "host-v0.2.3")
        .await
        .contains("\"running\""));
}

#[tokio::test]
async fn bare_version_tags_keep_no_prefix() {
    let bare = component("loan", "bb/loan", "");
    let t = Arc::new(
        FakeTransport::new()
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Floan/repository/tags",
                |_, _| tags(&["3.6.9", "3.6.8"]),
            )
            .on(
                Method::Get,
                "/api/v4/projects/bb%2Floan/repository/branches/develop",
                |_, _| branch("develop", "a1c9e2f"),
            ),
    );
    let plan = plan_tag(&client(&t), &bare, "develop", Bump::Patch, &none())
        .await
        .unwrap();
    assert_eq!(plan.tag_name, "3.6.10");
}

#[test]
fn reads_the_branch_a_tag_message_names() {
    assert_eq!(
        branch_in_message("Deploy host-v1.2.3 from develop").as_deref(),
        Some("develop")
    );
    assert_eq!(
        branch_in_message("Deploy 3.6.10 from release/1.2\n\nmore").as_deref(),
        Some("release/1.2")
    );
    assert_eq!(branch_in_message("hotfix for prod"), None);
    assert_eq!(branch_in_message("from "), None);
}

#[tokio::test]
async fn lists_tag_branch_from_message_and_branches_holding_its_commit() {
    let t = Arc::new(
        FakeTransport::new()
            .on(Method::Get, "/api/v4/projects/bb%2Fhost/repository/tags", |_, _| {
                json!([
                    {"name": "host-v0.2.4", "message": "Deploy host-v0.2.4 from master", "commit": {"id": "c4"}},
                    {"name": "host-v0.2.3", "message": "", "commit": {"id": "c3"}}
                ])
            })
            .on(Method::Get, "/api/v4/projects/bb%2Fhost/repository/commits/c3/refs", |_, _| {
                json!([{"type": "branch", "name": "uat"}, {"type": "branch", "name": "master"}, {"type": "branch", "name": "develop"}])
            }),
    );
    let c = client(&t);
    let list = version_tag_list(&c, &host(), &none()).await.unwrap();
    assert_eq!(
        (list[0].branch.as_deref(), list[0].sha.as_str()),
        (Some("master"), "c4")
    );
    assert_eq!(list[1].branch, None);
    let branches = tag_branches(
        &c,
        &host(),
        "c3",
        &["develop".into(), "master".into()],
        &none(),
    )
    .await
    .unwrap();
    assert_eq!(branches, ["develop", "master", "uat"]);
}

#[test]
fn only_a_production_job_asks_before_it_starts() {
    let plan = |stage: &str, job: &str, action: JobAction| JobPlan {
        component: "c".into(),
        project: "g/p".into(),
        tag: "1.2.3".into(),
        job_id: 1,
        job_name: job.into(),
        stage: stage.into(),
        action,
        short_sha: None,
        commit_title: None,
        redeploy: false,
    };
    assert!(!job_needs_confirm(&plan(
        "deploy-uat",
        "deploy_uat",
        JobAction::Play
    )));
    assert!(!job_needs_confirm(&plan(
        "dev",
        "deploy dev",
        JobAction::Play
    )));
    assert!(job_needs_confirm(&plan(
        "deploy",
        "deploy-production",
        JobAction::Play
    )));
    assert!(job_needs_confirm(&plan("prod", "release", JobAction::Play)));
    assert!(!job_needs_confirm(&plan(
        "prod",
        "release",
        JobAction::Retry
    )));
    let mut back = plan("deploy-uat", "deploy_uat", JobAction::Play);
    back.redeploy = true;
    assert!(job_needs_confirm(&back));
}

#[test]
fn finds_the_tag_each_environment_runs() {
    let j = |id: u64, name: &str, git_ref: &str, status: &str| {
        json!({"id": id, "name": name, "stage": format!("stage-{name}"), "ref": git_ref, "tag": true, "status": status,
            "finished_at": format!("2026-12-{:02}T00:00:00Z", id), "web_url": format!("https://gl.test/jobs/{id}")})
    };
    let jobs = vec![
        // dev: 0.2.4 is being deployed over 0.2.3.
        j(9, "deploy-dev", "host-v0.2.4", "running"),
        j(8, "deploy-dev", "host-v0.2.3", "success"),
        j(5, "deploy-dev", "host-v0.2.2", "success"),
        // uat: last success is 0.2.2 (the older success of 0.2.1 does not count).
        j(7, "deploy-uat", "host-v0.2.2", "success"),
        j(3, "deploy-uat", "host-v0.2.1", "success"),
        // Another component of the same project, and a branch pipeline: ignored.
        j(10, "deploy-dev", "admin-v1.0.0", "success"),
        json!({"id": 11, "name": "deploy-dev", "stage": "x", "ref": "develop", "tag": false, "status": "success"}),
        // prod: only a pending run so far.
        j(6, "deploy-prod", "host-v0.2.2", "pending"),
    ];
    let envs = env_deploys_from_jobs(&jobs, "host-v");
    let seen: Vec<(&str, Option<&str>, Option<&str>)> = envs
        .iter()
        .map(|e| (e.job.as_str(), e.tag.as_deref(), e.deploying.as_deref()))
        .collect();
    assert_eq!(
        seen,
        [
            ("deploy-dev", Some("host-v0.2.3"), Some("host-v0.2.4")),
            ("deploy-uat", Some("host-v0.2.2"), None),
            ("deploy-prod", None, Some("host-v0.2.2")),
        ]
    );
    assert_eq!(envs[0].finished_at.as_deref(), Some("2026-12-08T00:00:00Z"));
    assert_eq!(envs[1].url.as_deref(), Some("https://gl.test/jobs/7"));
}
