//! Everything the commands share: config (file + memory), tokens, the board, the log.

use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tg_dock_core::board::{BoardDeps, BoardEvent, BoardService};
use tg_dock_core::config::{setup_flags, validate_patch, Config, ConfigStore, GitHost, SetupFlags};
use tg_dock_core::http::{Log, Transport};
use tg_dock_core::logfile::LogFile;
use tg_dock_core::models::{BatchTagPlan, JobPlan, SourceId, TagPlan};
use tg_dock_core::plans::PlanStore;
use tg_dock_core::secrets::{current_secrets, redact, TokenKind, TokenProvider};
use ts_rs::TS;

pub const HTTP_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TokenFlags {
    pub jira: bool,
    pub gitlab: bool,
    pub github: bool,
}

/// What Settings shows: the config (never a token) and whether each token is set.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SettingsView {
    pub config: Config,
    pub has_token: TokenFlags,
    /// Jira / GitLab set up (URL and token): which screens show.
    pub setup: SetupFlags,
    pub config_path: String,
    pub log_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PatchResult {
    /// One message per rejected key; valid keys are saved anyway.
    pub errors: Vec<String>,
    /// The same messages by setting key ("jira.baseUrl").
    pub field_errors: std::collections::BTreeMap<String, String>,
}

/// A deploy write waiting for the user's confirmation (kept 5 minutes).
#[derive(Debug, Clone)]
pub enum DeployPlan {
    Tag(TagPlan),
    Batch(BatchTagPlan),
    Job(JobPlan),
}

pub struct AppPaths {
    pub config_file: PathBuf,
    pub log_file: PathBuf,
}

pub struct AppState {
    pub store: ConfigStore,
    pub config: Arc<RwLock<Config>>,
    pub tokens: Arc<dyn TokenProvider>,
    pub board: BoardService,
    pub log: Log,
    pub paths: AppPaths,
    pub plans: PlanStore<DeployPlan>,
}

/// Sources whose data depends on a settings key.
pub fn sources_for_key(key: &str) -> &'static [SourceId] {
    use SourceId::*;
    match key.split('.').next().unwrap_or("") {
        // The UI filters the sprint's issues itself: nothing to reload.
        "jira" if key == "jira.readyForTestStatuses" => &[],
        "jira" => &[Jira, Sprint, Cr],
        "gitlab" if key == "gitlab.crHistoryDays" => &[Cr],
        "gitlab" => &[Gitlab, Mr, Linearb, Deploy, Sprint, Cr],
        "github" => &[Mr],
        "gitHost" => &[Gitlab, Mr, Linearb, Deploy, Sprint, Cr],
        "sprint" if key == "sprint.boardId" => &[Sprint, Cr],
        "sprint" => &[Sprint],
        "deploy" => &[Deploy],
        "review" if key == "review.linearbBot" => &[Linearb],
        _ => &[],
    }
}

pub fn sources_for_token(kind: TokenKind) -> &'static [SourceId] {
    use SourceId::*;
    match kind {
        TokenKind::Jira => &[Jira, Sprint, Cr],
        TokenKind::Gitlab => &[Gitlab, Mr, Linearb, Deploy, Sprint, Cr],
        TokenKind::Github => &[Mr],
    }
}

impl AppState {
    pub fn new(
        paths: AppPaths,
        tokens: Arc<dyn TokenProvider>,
        transport: Arc<dyn Transport>,
        on_event: Arc<dyn Fn(BoardEvent) + Send + Sync>,
    ) -> Self {
        let store = ConfigStore::new(paths.config_file.clone());
        let config = Arc::new(RwLock::new(store.load()));
        let file = Arc::new(LogFile::new(paths.log_file.clone()));
        let log_tokens = tokens.clone();
        let log: Log = Arc::new(move |line: &str| {
            let clean = redact(line, &current_secrets(log_tokens.as_ref()));
            if cfg!(debug_assertions) {
                eprintln!("{clean}");
            }
            file.write(&clean);
        });
        let config_for_board = config.clone();
        let tokens_for_board = tokens.clone();
        let board = BoardService::new(BoardDeps {
            config: Arc::new(move || config_for_board.read().expect("config lock").clone()),
            token: Arc::new(move |k| tokens_for_board.get(k)),
            transport,
            log: log.clone(),
            on_event,
            clock: Arc::new(chrono::Utc::now),
            timeout: HTTP_TIMEOUT,
        });
        AppState {
            store,
            config,
            tokens,
            board,
            log,
            paths,
            plans: PlanStore::default(),
        }
    }

    pub fn config(&self) -> Config {
        self.config.read().expect("config lock").clone()
    }

    pub fn has_token(&self, kind: TokenKind) -> bool {
        self.tokens.get(kind).is_some()
    }

    pub fn settings_view(&self) -> SettingsView {
        let config = self.config();
        let (jira, gitlab, github) = (
            self.has_token(TokenKind::Jira),
            self.has_token(TokenKind::Gitlab),
            self.has_token(TokenKind::Github),
        );
        SettingsView {
            setup: setup_flags(&config, jira, gitlab, github),
            config,
            has_token: TokenFlags {
                jira,
                gitlab,
                github,
            },
            config_path: self.paths.config_file.display().to_string(),
            log_path: self.paths.log_file.display().to_string(),
        }
    }

    /// Validate, apply and save a settings patch. Returns the errors and the sources that were in
    /// use and must be reloaded.
    pub fn patch_settings(&self, patch: &Value) -> (PatchResult, Vec<SourceId>) {
        let validated = validate_patch(patch);
        let mut errors = validated.errors;
        let field_errors = validated.field_errors;
        if validated.values.is_empty() {
            return (
                PatchResult {
                    errors,
                    field_errors,
                },
                Vec::new(),
            );
        }
        let updated = {
            let mut config = self.config.write().expect("config lock");
            config.apply(&validated.values);
            config.clone()
        };
        if let Err(e) = self.store.save(&updated) {
            (self.log)(&format!("[settings] save failed: {e}"));
            errors.push(format!("Không ghi được file cấu hình: {e}"));
        }
        let mut sources: Vec<SourceId> = Vec::new();
        for key in validated.values.keys() {
            for s in sources_for_key(key) {
                if !sources.contains(s) {
                    sources.push(*s);
                }
            }
        }
        let active = self.board.invalidate(&sources);
        (
            PatchResult {
                errors,
                field_errors,
            },
            active,
        )
    }

    /// Replace the whole config (import of a TG Dock `config.json`); returns the sources to reload.
    pub fn replace_config(&self, next: Config) -> Result<Vec<SourceId>, String> {
        self.store
            .save(&next)
            .map_err(|e| format!("Không ghi được file cấu hình: {e}"))?;
        *self.config.write().expect("config lock") = next;
        (self.log)("[settings] config replaced from an imported file");
        Ok(self.board.invalidate(&tg_dock_core::board::ALL_SOURCES))
    }

    /// Store or clear a token; returns the sources to reload.
    pub fn set_token(&self, kind: TokenKind, token: Option<&str>) -> Result<Vec<SourceId>, String> {
        match token {
            Some(t) => self.tokens.set(kind, t)?,
            None => self.tokens.clear(kind)?,
        }
        (self.log)(&format!(
            "[settings] {} token {}",
            kind.as_str(),
            if token.is_some() { "saved" } else { "cleared" }
        ));
        Ok(self.board.invalidate(sources_for_token(kind)))
    }

    /// Base URLs links may point to.
    pub fn allowed_url_bases(&self) -> Vec<String> {
        let c = self.config();
        // Links open only on Jira and the chosen git host.
        let git = match c.git_host {
            GitHost::Gitlab => c.gitlab.base_url,
            GitHost::Github => c.github.base_url,
        };
        [c.jira.base_url, git]
            .into_iter()
            .filter(|u| !u.is_empty())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ready_for_test_statuses_reload_nothing() {
        assert!(sources_for_key("jira.readyForTestStatuses").is_empty());
        assert_eq!(
            sources_for_key("jira.jql"),
            &[SourceId::Jira, SourceId::Sprint, SourceId::Cr]
        );
    }
}
