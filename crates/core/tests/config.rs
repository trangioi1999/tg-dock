use serde_json::{json, Value};
use tg_dock_core::config::import::from_vscode_settings;
use tg_dock_core::config::*;
use tg_dock_core::models::WeekdayId::*;
use tg_dock_core::models::{MissingAction, MissingItemId};

fn ids(items: Vec<tg_dock_core::models::MissingItem>) -> Vec<MissingItemId> {
    items.into_iter().map(|m| m.id).collect()
}

// --- readConfig (task-pilot/test/config.test.ts) ---

#[test]
fn applies_defaults() {
    let c = Config::from_value(&json!({}));
    assert_eq!(c.version, 1);
    assert_eq!(c.jira.deployment, JiraDeployment::Cloud);
    assert_eq!(c.jira.base_url, "");
    assert_eq!(c.jira.jql, DEFAULT_JQL);
    assert_eq!(c.jira.max_results, 50);
    assert_eq!(c.gitlab.base_url, "https://gitlab.com");
    assert!(c.gitlab.project_ids.is_empty() && c.gitlab.group_ids.is_empty());
    assert_eq!(c.sprint.board_id, None);
    assert_eq!(c.sprint.hours_per_day, 8.0);
    assert_eq!(c.sprint.work_days, vec![Mon, Tue, Wed, Thu, Fri]);
    assert_eq!(c.cache.ttl_seconds, 300.0);
    assert_eq!(c.deploy.branches, ["develop", "master"]);
    assert!(c.deploy.components.is_empty() && c.deploy.presets.is_empty());
    assert!(c.repos.is_empty());
    assert_eq!(c.review.linearb_bot, "linearb-bot");
    assert_eq!(c.review.worktree_root, "~/.tg-dock/worktrees");
    assert_eq!(c.agent.default_agent, AgentKind::Claude);
    assert_eq!(c.agent.timeout_minutes, 20.0);
    assert_eq!(c.agent.max_parallel, 2);
    assert_eq!(c.agent.claude.command, "claude");
    assert_eq!(c.agent.claude.args[0..2], ["-p", "{prompt}"]);
    assert_eq!(c.agent.claude.model, "sonnet");
    assert_eq!(c.agent.claude.models, ["sonnet", "opus", "haiku"]);
    assert_eq!(c.agent.kiro.command, "kiro-cli");
    assert_eq!(
        c.agent.kiro.args,
        [
            "chat",
            "--no-interactive",
            "--trust-tools=read,write,grep,glob",
            "{prompt}"
        ]
    );
    assert_eq!(c.ui.theme, Theme::System);
    assert!(c.system.tray && !c.system.launch_at_login);
    assert_eq!(c.system.poll_minutes, 10);
    assert!(c.system.auto_update);
    assert!(c.notify.linearb_new && c.notify.agent_done && c.notify.tag_pipeline_failed);
    assert_eq!(Config::default(), c);
}

#[test]
fn merges_the_legacy_single_group_into_group_ids() {
    let c = Config::from_value(&json!({"gitlab": {
        "groupIds": ["bb/team", " /bb/ops/ ", "bb/team"], "groupId": "bb/legacy"}}));
    assert_eq!(c.gitlab.group_ids, ["bb/team", "bb/ops", "bb/legacy"]);
    let c = Config::from_value(&json!({"gitlab": {"groupId": "bb/team", "groupIds": ["bb/team"]}}));
    assert_eq!(c.gitlab.group_ids, ["bb/team"]);
}

#[test]
fn normalizes_and_clamps_values() {
    let c = Config::from_value(&json!({
        "jira": {"deployment": "server", "baseUrl": " https://jira.example.com/ ", "maxResults": 5000},
        "gitlab": {"baseUrl": "https://git.example.com///", "projectIds": [" group/app ", "group/app", 42, ""]},
        "sprint": {"boardId": 34, "workDays": ["sun", "mon", "bogus"]},
        "cache": {"ttlSeconds": -5}
    }));
    assert_eq!(c.jira.deployment, JiraDeployment::Server);
    assert_eq!(c.jira.base_url, "https://jira.example.com");
    assert_eq!(c.jira.max_results, 1000);
    assert_eq!(c.gitlab.base_url, "https://git.example.com");
    assert_eq!(c.gitlab.project_ids, ["group/app"]);
    assert!(c.gitlab.group_ids.is_empty());
    assert_eq!(c.sprint.board_id, Some(34));
    assert_eq!(c.sprint.work_days, vec![Mon, Sun]);
    assert_eq!(c.cache.ttl_seconds, 0.0);
}

#[test]
fn the_old_default_jql_moves_to_the_new_one() {
    let old = Config::from_value(&json!({"jira": {"jql": OLD_DEFAULT_JQL}}));
    assert_eq!(old.jira.jql, DEFAULT_JQL);
    assert!(DEFAULT_JQL.contains("sprint IN openSprints()"));
    // A JQL the user wrote is kept.
    let own = Config::from_value(&json!({"jira": {"jql": "project = BB"}}));
    assert_eq!(own.jira.jql, "project = BB");
}

#[test]
fn wrong_types_fall_back_to_defaults() {
    let c = Config::from_value(&json!({
        "jira": {"maxResults": "50", "jql": "   ", "deployment": 7},
        "sprint": {"boardId": 2.5, "hoursPerDay": "8"},
        "agent": {"default": "kiro", "maxParallel": 2.6, "claude": {"args": [], "models": ["", "opus"]}},
        "system": {"tray": "yes", "pollMinutes": 0},
        "ui": {"theme": "dark"}
    }));
    assert_eq!(c.jira.max_results, 50);
    assert_eq!(c.jira.jql, DEFAULT_JQL);
    assert_eq!(c.jira.deployment, JiraDeployment::Cloud);
    assert_eq!(c.sprint.board_id, None);
    assert_eq!(c.sprint.hours_per_day, 8.0);
    assert_eq!(c.agent.default_agent, AgentKind::Kiro);
    assert_eq!(c.agent.max_parallel, 3);
    assert_eq!(c.agent.claude.args, Config::default().agent.claude.args);
    assert_eq!(c.agent.claude.models, ["opus"]);
    assert!(c.system.tray);
    assert_eq!(c.system.poll_minutes, 1);
    assert_eq!(c.ui.theme, Theme::Dark);
    assert_eq!(Config::from_value(&json!([1, 2])), Config::default());
}

// --- deploy settings (task-pilot/test/deploy.test.ts) ---

#[test]
fn reads_components_and_defaults_branches() {
    let c = Config::from_value(&json!({"deploy": {"components": [
        {"name": "host", "project": "bb/host", "tagPrefix": "host-v"}]}}));
    assert_eq!(
        c.deploy.components,
        vec![DeployComponentConfig {
            name: "host".into(),
            project: "bb/host".into(),
            tag_prefix: "host-v".into(),
            icon: None,
            color: None
        }]
    );
    assert_eq!(c.deploy.branches, ["develop", "master"]);
    let c = Config::from_value(&json!({"deploy": {"components": [
        {"name": "a b", "project": "x", "tagPrefix": "p"}]}}));
    assert!(c.deploy.components.is_empty());
}

#[test]
fn validates_deploy_patches() {
    let host = json!({"name": "host", "project": "bb/host", "tagPrefix": "host-v"});
    assert!(validate_patch(&json!({"deploy.components": [host]}))
        .errors
        .is_empty());
    // Tags that are just "1.2.3" have no prefix.
    assert!(validate_patch(
        &json!({"deploy.components": [{"name": "host", "project": "bb/host", "tagPrefix": ""}]})
    )
    .errors
    .is_empty());
    assert_eq!(
        validate_patch(
            &json!({"deploy.components": [{"name": "host", "project": "bb/host", "tagPrefix": "a b"}]})
        )
        .errors
        .len(),
        1
    );
    assert_eq!(
        validate_patch(
            &json!({"deploy.components": [{"name": "host", "project": "", "tagPrefix": "host-v"}]})
        )
        .errors
        .len(),
        1
    );
    assert_eq!(
        validate_patch(&json!({"deploy.components": [
            {"name": "a", "project": "p", "tagPrefix": "a-v"},
            {"name": "a", "project": "q", "tagPrefix": "b-v"}]}))
        .errors
        .len(),
        1
    );
    let r = validate_patch(&json!({"deploy.branches": ["develop", "release/0.3"]}));
    assert_eq!(
        Value::Object(r.values),
        json!({"deploy.branches": ["develop", "release/0.3"]})
    );
    assert_eq!(
        validate_patch(&json!({"deploy.branches": ["bad branch"]}))
            .errors
            .len(),
        1
    );
}

#[test]
fn component_icon_color_and_presets() {
    let r = validate_patch(&json!({
        "deploy.components": [{"name": "payment", "project": "/bb/payment-service/", "tagPrefix": "payment-v",
            "icon": "card", "color": "#E2621F"}],
        "deploy.presets": [{"name": " Thanh toán ", "components": ["payment", "gateway", "payment"]}]
    }));
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!(
        r.values["deploy.components"],
        json!([{"name": "payment", "project": "bb/payment-service", "tagPrefix": "payment-v",
            "icon": "card", "color": "#E2621F"}])
    );
    assert_eq!(
        r.values["deploy.presets"],
        json!([{"name": "Thanh toán", "components": ["payment", "gateway"]}])
    );
    let bad = validate_patch(&json!({
        "deploy.components": [{"name": "p", "project": "x/p", "tagPrefix": "p-v", "color": "red"}],
        "deploy.presets": [{"name": "", "components": ["p"]}]
    }));
    assert_eq!(bad.errors.len(), 2);
}

// --- missing configuration ---

#[test]
fn lists_what_jira_cloud_still_needs() {
    let c = Config::from_value(&json!({}));
    assert_eq!(
        ids(jira_missing(&c, false)),
        ["jira.baseUrl", "jira.email", "jira.token"]
    );
    let labels: Vec<_> = jira_missing(&c, false)
        .into_iter()
        .map(|m| m.label)
        .collect();
    assert_eq!(
        labels,
        [
            "Base URL của Jira",
            "Email đăng nhập Jira (Cloud)",
            "Jira API token"
        ]
    );
}

#[test]
fn does_not_ask_for_an_email_on_server() {
    let c = Config::from_value(
        &json!({"jira": {"deployment": "server", "baseUrl": "https://jira.local"}}),
    );
    assert!(jira_missing(&c, true).is_empty());
    assert_eq!(
        jira_missing(&c, false)[0].label,
        "Jira Personal Access Token"
    );
}

#[test]
fn checks_gitlab_sprint_and_deploy() {
    let c = Config::from_value(
        &json!({"jira": {"baseUrl": "https://x.atlassian.net", "email": "a@b.c"}}),
    );
    let actions: Vec<_> = gitlab_missing(&c, false)
        .into_iter()
        .map(|m| m.action)
        .collect();
    assert_eq!(actions, [MissingAction::SetGitLabToken]);
    assert_eq!(ids(sprint_missing(&c, true)), ["sprint.boardId"]);
    let d = deploy_missing(&c, true);
    assert_eq!(ids(d.clone()), ["deploy.components"]);
    assert_eq!(
        d[0].label,
        "Danh sách thành phần deploy (tên, repo, tiền tố tag)"
    );
}

// --- validateSettingsPatch ---

#[test]
fn accepts_and_cleans_valid_values() {
    let r = validate_patch(&json!({
        "jira.baseUrl": "https://x.atlassian.net/",
        "jira.email": " me@x.com ",
        "gitlab.projectIds": ["a/b", " a/b ", "c"],
        "sprint.workDays": ["fri", "mon"],
        "sprint.boardId": null
    }));
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!(
        Value::Object(r.values),
        json!({
            "jira.baseUrl": "https://x.atlassian.net",
            "jira.email": "me@x.com",
            "gitlab.projectIds": ["a/b", "c"],
            "sprint.workDays": ["mon", "fri"],
            "sprint.boardId": null
        })
    );
}

#[test]
fn rejects_bad_values_and_unknown_keys() {
    let r = validate_patch(
        &json!({"jira.baseUrl":"ftp://x","jira.jql":"  ","jira.maxResults":2.5,
        "sprint.workDays":[],"cache.ttlSeconds":"300","jira.token":"nope"}),
    );
    assert!(r.values.is_empty());
    assert_eq!(r.errors.len(), 6);
}

#[test]
fn rejects_non_objects() {
    assert_eq!(validate_patch(&Value::Null).errors.len(), 1);
    assert_eq!(validate_patch(&json!([1])).errors.len(), 1);
    assert_eq!(
        validate_patch(&json!([1])).errors[0],
        "Dữ liệu cài đặt không hợp lệ."
    );
}

#[test]
fn unknown_patch_key_is_rejected() {
    let r = validate_patch(&json!({"gitlab.token": "x"}));
    assert!(r.values.is_empty());
    assert_eq!(r.errors, [r#"Không cho phép thay đổi "gitlab.token"."#]);
    for key in [
        "start.branchPattern",
        "sessions.gridSize",
        "agent.claude.command",
        "agent.claude.args",
        "jira",
    ] {
        assert_eq!(
            validate_patch(&json!({ key: "x" })).errors.len(),
            1,
            "{key}"
        );
    }
}

#[test]
fn poll_minutes_range() {
    assert_eq!(
        validate_patch(&json!({"system.pollMinutes": 0})).errors,
        ["Chu kỳ kiểm tra phải từ 1 đến 120 phút."]
    );
    assert_eq!(
        validate_patch(&json!({"system.pollMinutes": 121}))
            .errors
            .len(),
        1
    );
    assert_eq!(
        validate_patch(&json!({"system.pollMinutes": 2.5}))
            .errors
            .len(),
        1
    );
    let r = validate_patch(&json!({"system.pollMinutes": 10}));
    assert!(r.errors.is_empty());
    assert_eq!(r.values["system.pollMinutes"], json!(10));
}

#[test]
fn new_keys_validate() {
    let r = validate_patch(&json!({
        "repos": [{"path": " ~/code/payment-service ", "project": "/bb/payment-service/"}],
        "review.linearbBot": " linearb ",
        "review.worktreeRoot": "~/wt",
        "agent.timeoutMinutes": 30,
        "agent.claude.model": "opus",
        "ui.theme": "light",
        "system.tray": false,
        "system.launchAtLogin": true,
        "system.autoUpdate": false,
        "notify.linearbNew": false,
        "notify.agentDone": true,
        "notify.tagPipelineFailed": false
    }));
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!(
        r.values["repos"],
        json!([{"path": "~/code/payment-service", "project": "bb/payment-service"}])
    );
    assert_eq!(r.values["review.linearbBot"], json!("linearb"));
    let bad = validate_patch(&json!({
        "repos": [{"path": "", "project": "x"}],
        "review.linearbBot": "bad name",
        "review.worktreeRoot": " ",
        "agent.timeoutMinutes": 0,
        "agent.claude.model": "",
        "ui.theme": "pink",
        "system.tray": "yes",
        "notify.agentDone": 1
    }));
    assert!(bad.values.is_empty());
    assert_eq!(bad.errors.len(), 8);
}

#[test]
fn apply_updates_only_the_given_keys() {
    let mut c = Config::default();
    let r = validate_patch(
        &json!({"jira.baseUrl": "https://x.atlassian.net/", "sprint.boardId": 7,
        "agent.default": "kiro", "ui.theme": "dark", "system.pollMinutes": 30, "agent.claude.model": "opus"}),
    );
    assert!(r.errors.is_empty());
    c.apply(&r.values);
    assert_eq!(c.jira.base_url, "https://x.atlassian.net");
    assert_eq!(c.sprint.board_id, Some(7));
    assert_eq!(c.agent.default_agent, AgentKind::Kiro);
    assert_eq!(c.ui.theme, Theme::Dark);
    assert_eq!(c.system.poll_minutes, 30);
    assert_eq!(c.agent.claude.model, "opus");
    assert_eq!(c.gitlab, Config::default().gitlab);
}

// --- store ---

#[test]
fn missing_file_gives_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let store = ConfigStore::new(dir.path().join("config.json"));
    assert_eq!(store.load(), Config::default());
}

#[test]
fn corrupt_file_is_kept_aside() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    std::fs::write(&path, "{oops").unwrap();
    let store = ConfigStore::new(path.clone());
    assert_eq!(store.load(), Config::default());
    assert_eq!(
        std::fs::read_to_string(dir.path().join("config.json.bad")).unwrap(),
        "{oops"
    );
    assert!(!path.exists());
}

#[test]
fn partially_wrong_file_keeps_good_keys() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    std::fs::write(&path, r#"{"version":1,"jira":{"baseUrl":"https://x.atlassian.net","maxResults":"lots"},"sprint":{"hoursPerDay":7.5}}"#).unwrap();
    let c = ConfigStore::new(path.clone()).load();
    assert_eq!(c.jira.base_url, "https://x.atlassian.net");
    assert_eq!(c.jira.max_results, 50);
    assert_eq!(c.sprint.hours_per_day, 7.5);
    assert!(path.exists());
    assert!(!dir.path().join("config.json.bad").exists());
}

#[test]
fn save_then_load_round_trips() {
    let dir = tempfile::tempdir().unwrap();
    let store = ConfigStore::new(dir.path().join("nested").join("config.json"));
    let mut c = Config::default();
    let r = validate_patch(&json!({
        "jira.baseUrl": "https://acme.atlassian.net",
        "deploy.components": [{"name": "payment", "project": "bb/payment-service", "tagPrefix": "payment-v", "icon": "card"}],
        "deploy.presets": [{"name": "Thanh toán", "components": ["payment"]}],
        "repos": [{"path": "~/code/p", "project": "bb/p"}],
        "sprint.hoursPerDay": 7.5
    }));
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    c.apply(&r.values);
    store.save(&c).unwrap();
    assert!(!dir.path().join("nested").join("config.json.tmp").exists());
    let text = std::fs::read_to_string(dir.path().join("nested").join("config.json")).unwrap();
    assert!(!text.to_lowercase().contains("token"));
    assert_eq!(store.load(), c);
}

// --- import from TaskPilot ---

#[test]
fn import_keeps_urls_inside_strings() {
    let text = include_str!("fixtures/vscode-settings.jsonc");
    let r = from_vscode_settings(text);
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!(
        r.values["jira.baseUrl"],
        json!("https://acme.atlassian.net")
    );
    assert_eq!(r.values["jira.email"], json!("dev@acme.test"));
    assert_eq!(
        r.values["jira.jql"],
        json!("project = BB /* not a comment */ AND text ~ \"a//b\"")
    );
    assert_eq!(
        r.values["gitlab.projectIds"],
        json!(["bb/payment-service", "bb/gateway"])
    );
    assert_eq!(r.values["gitlab.groupIds"], json!(["bb/legacy"]));
    assert_eq!(r.values["agent.maxParallel"], json!(3));
    assert!(r.values.keys().all(|k| !k.starts_with("editor.")
        && !k.starts_with("sessions.")
        && !k.starts_with("start.")
        && !k.starts_with("workbench.")
        && k != "agent.claude.args"));
}

#[test]
fn import_reports_bad_values_and_bad_files() {
    let r = from_vscode_settings(
        r#"{"taskpilot.jira.maxResults": 0, "taskpilot.jira.email": "a@b.c"}"#,
    );
    assert_eq!(r.errors.len(), 1);
    assert_eq!(r.values["jira.email"], json!("a@b.c"));
    assert_eq!(from_vscode_settings("{ not json").errors.len(), 1);
    assert_eq!(from_vscode_settings("[]").errors.len(), 1);
    assert!(from_vscode_settings("{}").values.is_empty());
}

#[test]
fn strip_jsonc_handles_escapes_and_unterminated_comments() {
    use tg_dock_core::config::import::strip_jsonc;
    assert_eq!(
        strip_jsonc(r#"{"a": "x\"//y", } // c"#),
        r#"{"a": "x\"//y" } "#
    );
    assert_eq!(strip_jsonc("[1, 2, /* c */ ]"), "[1, 2  ]");
    assert_eq!(strip_jsonc("{\"a\": 1 /* never closed"), "{\"a\": 1 ");
    assert_eq!(strip_jsonc("\u{feff}{}"), "{}");
}

#[test]
fn non_utf8_file_is_kept_aside() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    std::fs::write(&path, b"{\"jira\": \"\xff\xfe\"}").unwrap();
    let store = ConfigStore::new(path.clone());
    assert_eq!(store.load(), Config::default());
    assert!(dir.path().join("config.json.bad").exists());
    assert!(!path.exists());
}

#[test]
fn imports_from_the_first_settings_files() {
    use tg_dock_core::config::import::{import_from_files, settings_candidates};
    let tmp = tempfile::tempdir().unwrap();
    let code = tmp.path().join("code.json");
    let kiro = tmp.path().join("kiro.json");
    let none = tmp.path().join("plain.json");
    std::fs::write(
        &code,
        r#"{ // VS Code
        "taskpilot.jira.baseUrl": "https://acme.atlassian.net",
        "taskpilot.jira.maxResults": "x",
        "editor.fontSize": 13,
    }"#,
    )
    .unwrap();
    std::fs::write(&kiro, r#"{"taskpilot.jira.baseUrl": "https://other.atlassian.net", "taskpilot.jira.maxResults": 80, "taskpilot.review.linearbBot": "lb"}"#).unwrap();
    std::fs::write(&none, r#"{"editor.fontSize": 12}"#).unwrap();
    let missing = tmp.path().join("missing.json");
    let (patch, used) = import_from_files(&[missing, none, code.clone(), kiro.clone()]);
    assert_eq!(
        used,
        vec![code.display().to_string(), kiro.display().to_string()]
    );
    assert_eq!(patch.values["jira.baseUrl"], "https://acme.atlassian.net");
    assert_eq!(patch.values["jira.maxResults"], 80);
    assert_eq!(patch.values["review.linearbBot"], "lb");
    assert!(patch.field_errors.is_empty(), "{:?}", patch.field_errors);
    assert!(patch.errors.is_empty(), "{:?}", patch.errors);

    let found = settings_candidates(std::path::Path::new("/home/me"), None);
    assert!(found.iter().all(|p| p.ends_with("User/settings.json")));
    assert_eq!(found.len(), 2);
}

#[test]
fn import_file_tells_tg_dock_config_from_vscode_settings() {
    use tg_dock_core::config::import::{read_import_file, FileImport};
    let tg = "\u{feff}{\"version\":1,\"jira\":{\"baseUrl\":\"https://x.atlassian.net\",\"email\":\"a@b.c\"},\"gitlab\":{\"baseUrl\":\"https://gitlab.x.vn\"}}";
    match read_import_file(tg).unwrap() {
        FileImport::TgDock(c) => {
            assert_eq!(c.jira.base_url, "https://x.atlassian.net");
            assert_eq!(c.gitlab.base_url, "https://gitlab.x.vn");
        }
        other => panic!("{other:?}"),
    }
    let vs = "{ // comment\n \"editor.fontSize\": 13, \"taskpilot.gitlab.baseUrl\": \"https://gitlab.x.vn\" }";
    match read_import_file(vs).unwrap() {
        FileImport::TaskPilot(p) => assert!(p.values.contains_key("gitlab.baseUrl")),
        other => panic!("{other:?}"),
    }
    assert!(read_import_file("{\"editor.fontSize\": 13}").is_err());
    assert!(read_import_file("not json").is_err());
}

#[test]
fn cr_history_days_defaults_to_three_months_and_is_clamped() {
    assert_eq!(Config::default().gitlab.cr_history_days, 90);
    let c = Config::from_value(&serde_json::json!({"gitlab": {"crHistoryDays": 5000}}));
    assert_eq!(c.gitlab.cr_history_days, 365);
    let c = Config::from_value(&serde_json::json!({"gitlab": {"crHistoryDays": 30}}));
    assert_eq!(c.gitlab.cr_history_days, 30);
}

// --- setup flags and Ready for test statuses ---

#[test]
fn setup_needs_a_valid_url_and_a_token() {
    let mut c = Config::default();
    c.jira.base_url = "https://x.atlassian.net".into();
    assert_eq!(
        setup_flags(&c, true, false, false),
        SetupFlags {
            jira: true,
            gitlab: false,
            github: false
        }
    );
    assert!(!setup_flags(&c, false, false, false).jira);
    c.jira.base_url = String::new();
    assert!(!setup_flags(&c, true, false, false).jira);
    // The GitLab URL always has a default: only the token decides (a team's file has none).
    assert!(setup_flags(&c, false, true, false).gitlab);
    assert!(!setup_flags(&c, false, false, false).gitlab);
    // Only the chosen git host counts.
    assert!(!setup_flags(&c, false, true, true).github);
    c.git_host = GitHost::Github;
    let flags = setup_flags(&c, false, true, true);
    assert!(flags.github && !flags.gitlab);
}

#[test]
fn ready_for_test_statuses_are_cleaned() {
    let r = validate_patch(
        &json!({"jira.readyForTestStatuses": [" Ready for test ", "UAT testing", "", "ready for test"]}),
    );
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!(
        r.values["jira.readyForTestStatuses"],
        json!(["Ready for test", "UAT testing"])
    );
    assert!(!validate_patch(&json!({"jira.readyForTestStatuses": "x"}))
        .errors
        .is_empty());
    assert!(Config::from_value(&json!({}))
        .jira
        .ready_for_test_statuses
        .is_empty());
    assert_eq!(
        Config::from_value(&json!({"jira": {"readyForTestStatuses": ["QA", " qa ", "UAT"]}}))
            .jira
            .ready_for_test_statuses,
        ["QA", "UAT"]
    );
}
