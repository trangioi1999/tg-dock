//! Loaders run inside Tauri async commands, which need `Send` futures.

use std::sync::Arc;

use chrono::Local;
use tg_dock_core::config::JiraDeployment;
use tg_dock_core::gitlab::dashboard::{load_dashboard, LinkOptions};
use tg_dock_core::gitlab::deploy::{load_deploy, plan_batch};
use tg_dock_core::gitlab::linearb::load_linearb;
use tg_dock_core::gitlab::mr::{load_merge_requests, load_mr_detail};
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::{FakeTransport, Http};
use tg_dock_core::jira::sprint::{load_sprint_report, SprintLoadOptions};
use tg_dock_core::jira::tasks::load_jira_data;
use tg_dock_core::jira::JiraClient;
use tokio_util::sync::CancellationToken;

fn assert_send<T: Send>(_: T) {}

#[allow(dead_code)]
fn assert_board_send(b: tg_dock_core::board::BoardService) {
    assert_send(async move {
        b.ensure(&[]).await;
        b.refresh(&[]).await;
        b.test_connection().await
    });
}

#[test]
fn loaders_are_send() {
    let http = Http::new(Arc::new(FakeTransport::new()));
    let jira = JiraClient::new(http.clone(), JiraDeployment::Cloud, "https://j", "e", "t");
    let gitlab = GitLabClient::new(http, "https://g", "t");
    let cancel = CancellationToken::new();
    let options = LinkOptions::default();
    assert_send(load_jira_data(&jira, "jql", 10, &cancel, None));
    assert_send(load_dashboard(&gitlab, &options, &cancel, None));
    assert_send(load_merge_requests(&gitlab, &cancel, None));
    assert_send(load_mr_detail(&gitlab, 1, 2, "me", &cancel));
    assert_send(load_linearb(&gitlab, "bot", &cancel));
    assert_send(load_deploy(&gitlab, &[], &[], &cancel));
    assert_send(plan_batch(
        &gitlab,
        &[],
        "develop",
        tg_dock_core::models::Bump::Patch,
        &cancel,
    ));
    let days = [];
    assert_send(load_sprint_report(
        &jira,
        SprintLoadOptions {
            board_id: 1,
            hours_per_day: 8.0,
            work_days: &days,
            load_pushes: None,
            now: Local::now(),
            cancel: &cancel,
            log: None,
        },
    ));
}
