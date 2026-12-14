use std::sync::{Arc, Mutex};

use serde_json::json;
use tg_dock_app_lib::state::*;
use tg_dock_core::board::BoardEvent;
use tg_dock_core::http::FakeTransport;
use tg_dock_core::models::{SourceId, SourceStatus};
use tg_dock_core::secrets::{MemoryTokens, TokenKind};

fn app(dir: &std::path::Path) -> (AppState, Arc<Mutex<Vec<BoardEvent>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let ev = events.clone();
    let state = AppState::new(
        AppPaths {
            config_file: dir.join("config.json"),
            log_file: dir.join("logs/tg-dock.log"),
        },
        Arc::new(MemoryTokens::default()),
        Arc::new(FakeTransport::new()),
        Arc::new(move |e| ev.lock().unwrap().push(e)),
    );
    (state, events)
}

#[test]
fn patch_saves_valid_keys_and_reports_errors() {
    let dir = tempfile::tempdir().unwrap();
    let (state, _) = app(dir.path());
    let (result, active) = state.patch_settings(&json!({"jira.baseUrl": "https://acme.atlassian.net/", "jira.maxResults": "lots", "nope": 1}));
    assert_eq!(
        result.field_errors.keys().collect::<Vec<_>>(),
        ["jira.maxResults", "nope"]
    );
    assert_eq!(result.errors.len(), 2, "{:?}", result.errors);
    assert!(active.is_empty());
    assert_eq!(state.config().jira.base_url, "https://acme.atlassian.net");
    let saved: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.path().join("config.json")).unwrap())
            .unwrap();
    assert_eq!(saved["jira"]["baseUrl"], "https://acme.atlassian.net");
    // A new state reads the saved file.
    let (again, _) = app(dir.path());
    assert_eq!(again.config().jira.base_url, "https://acme.atlassian.net");
}

#[tokio::test]
async fn patch_and_token_changes_invalidate_sources_in_use() {
    let dir = tempfile::tempdir().unwrap();
    let (state, _) = app(dir.path());
    // Unconfigured counts as "in use": the user has looked at it.
    state
        .board
        .ensure(&[SourceId::Deploy, SourceId::Jira])
        .await;
    assert_eq!(
        state.board.state().deploy.status,
        SourceStatus::Unconfigured
    );
    let (_, active) = state.patch_settings(&json!({"deploy.branches": ["develop"]}));
    assert_eq!(active, vec![SourceId::Deploy]);
    assert_eq!(state.board.state().deploy.status, SourceStatus::Idle);

    let active = state
        .set_token(TokenKind::Jira, Some("  secret-token "))
        .unwrap();
    assert_eq!(active, vec![SourceId::Jira]);
    assert_eq!(
        state.tokens.get(TokenKind::Jira).as_deref(),
        Some("secret-token")
    );
    assert!(state.settings_view().has_token.jira);
    state.set_token(TokenKind::Jira, None).unwrap();
    assert!(!state.settings_view().has_token.jira);
}

#[test]
fn the_log_never_holds_a_token() {
    let dir = tempfile::tempdir().unwrap();
    let (state, _) = app(dir.path());
    state
        .tokens
        .set(TokenKind::Gitlab, "glpat-secret-1")
        .unwrap();
    (state.log)("GET https://gl/api?x=glpat-secret-1 with PRIVATE-TOKEN: glpat-other");
    let text = std::fs::read_to_string(dir.path().join("logs/tg-dock.log")).unwrap();
    assert!(!text.contains("glpat-secret-1"));
    assert!(!text.contains("glpat-other"));
    assert!(text.contains("x=*** with PRIVATE-TOKEN: ***"));
}

#[test]
fn settings_view_has_no_token_and_links_are_limited() {
    let dir = tempfile::tempdir().unwrap();
    let (state, _) = app(dir.path());
    state
        .tokens
        .set(TokenKind::Gitlab, "glpat-secret-1")
        .unwrap();
    let json = serde_json::to_string(&state.settings_view()).unwrap();
    assert!(!json.contains("glpat-secret-1"));
    assert!(json.contains("\"hasToken\":{\"jira\":false,\"gitlab\":true,\"github\":false}"));
    assert_eq!(state.allowed_url_bases(), vec!["https://gitlab.com"]);
    assert!(tg_dock_core::url_policy::is_allowed_external_url(
        "https://gitlab.com/g/p/-/merge_requests/1",
        &state.allowed_url_bases()
    ));
    assert!(!tg_dock_core::url_policy::is_allowed_external_url(
        "https://evil.test/",
        &state.allowed_url_bases()
    ));
}

#[test]
fn keys_map_to_sources() {
    assert_eq!(
        sources_for_key("gitlab.baseUrl"),
        &[
            SourceId::Gitlab,
            SourceId::Mr,
            SourceId::Linearb,
            SourceId::Deploy,
            SourceId::Sprint,
            SourceId::Cr
        ]
    );
    assert_eq!(sources_for_key("gitlab.crHistoryDays"), &[SourceId::Cr]);
    assert_eq!(
        sources_for_key("sprint.boardId"),
        &[SourceId::Sprint, SourceId::Cr]
    );
    assert_eq!(sources_for_key("review.linearbBot"), &[SourceId::Linearb]);
    assert!(sources_for_key("review.worktreeRoot").is_empty());
    assert!(sources_for_key("ui.theme").is_empty());
}
