use serde_json::json;
use tg_dock_core::config::import::{read_import_file, FileImport};
use tg_dock_core::config::share::*;
use tg_dock_core::config::*;

fn setup() -> Config {
    Config::from_value(&json!({
        "jira": {"baseUrl": "https://jira.acme.vn", "deployment": "server", "email": "me@acme.vn", "jql": "project = BB"},
        "gitlab": {"baseUrl": "https://gitlab.acme.vn", "groupIds": ["fe"]},
        "repos": [{"path": "/code/web", "project": "fe/web"}, {"path": "/other/admin", "project": "fe/admin"}]
    }))
}

#[test]
fn an_export_has_no_email_and_reads_back_as_a_tg_dock_config() {
    let v = export_shared(&setup(), "2026-12-10T10:00:00+07:00", "1.1.6");
    assert_eq!(v["jira"]["email"], json!(""));
    assert_eq!(v["$tgDock"]["kind"], json!(SHARED_KIND));
    let text = serde_json::to_string(&v).unwrap();
    assert!(!text.contains("me@acme.vn"));
    let FileImport::TgDock(back) = read_import_file(&text).unwrap() else {
        panic!("not read as a TG Dock config")
    };
    assert_eq!(back.jira.base_url, "https://jira.acme.vn");
    assert_eq!(back.jira.jql, "project = BB");
    assert_eq!(back.gitlab.group_ids, vec!["fe".to_string()]);
}

#[test]
fn an_import_keeps_this_machines_email_and_only_repo_folders_it_has() {
    let shared = Config::from_value(&export_shared(&setup(), "t", "v"));
    let here = Config::from_value(&json!({
        "jira": {"email": "new@acme.vn"},
        "repos": [{"path": "/mine/api", "project": "be/api"}, {"path": "/code/web", "project": "fe/web"}]
    }));
    let (next, notes) = fit_imported(shared, &here, |p| p != "/other/admin");
    assert_eq!(next.jira.email, "new@acme.vn");
    let paths: Vec<&str> = next.repos.iter().map(|r| r.path.as_str()).collect();
    assert_eq!(paths, vec!["/code/web", "/mine/api"]);
    assert_eq!(notes.missing_repos.len(), 1);
    assert_eq!(notes.missing_repos[0].project, "fe/admin");
}
