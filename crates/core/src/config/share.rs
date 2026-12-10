//! Sharing a setup between machines: a team (FE, BE…) exports its config once and each new
//! machine imports it. Tokens are never in the file (they live in the OS keychain), and neither is
//! the Jira login email; local repo folders that don't exist on the new machine are dropped.

use serde_json::{json, Value};

use super::{Config, RepoLink};

/// Marks a file made by "Export for teammates".
pub const SHARED_KIND: &str = "tg-dock-shared-config";

/// The config as a file for teammates: no tokens, no Jira login email.
pub fn export_shared(config: &Config, exported_at: &str, app_version: &str) -> Value {
    let mut v = serde_json::to_value(config).unwrap_or_else(|_| json!({}));
    if let Some(jira) = v.get_mut("jira").and_then(Value::as_object_mut) {
        jira.insert("email".into(), Value::String(String::new()));
    }
    if let Some(obj) = v.as_object_mut() {
        obj.insert(
            "$tgDock".into(),
            json!({ "kind": SHARED_KIND, "exportedAt": exported_at, "appVersion": app_version }),
        );
    }
    v
}

/// What importing a TG Dock config changes beyond the file itself.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MergeNotes {
    /// Repo folders in the file that this machine doesn't have.
    pub missing_repos: Vec<RepoLink>,
}

/// The imported config, fitted to this machine: the Jira email already set here is kept when the
/// file has none; repo folders are the file's that exist here plus this machine's own.
pub fn fit_imported(
    mut incoming: Config,
    current: &Config,
    exists: impl Fn(&str) -> bool,
) -> (Config, MergeNotes) {
    if incoming.jira.email.trim().is_empty() {
        incoming.jira.email = current.jira.email.clone();
    }
    let (kept, missing): (Vec<RepoLink>, Vec<RepoLink>) =
        incoming.repos.into_iter().partition(|r| exists(&r.path));
    let mut repos = kept;
    for r in &current.repos {
        if !repos.iter().any(|x| x.path == r.path) {
            repos.push(r.clone());
        }
    }
    incoming.repos = repos;
    (
        incoming,
        MergeNotes {
            missing_repos: missing,
        },
    )
}
