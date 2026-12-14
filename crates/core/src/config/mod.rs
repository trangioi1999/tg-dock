//! App configuration (`config.json`): read leniently, validate patches, store atomically,
//! import from TaskPilot. Translated from `task-pilot/src/config.ts` (spec §4).
//!
//! The config never holds a token: tokens live in the OS keychain (app side).

pub mod import;
pub mod share;
pub mod store;
pub mod validate;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;

use crate::models::{MissingAction, MissingItem, MissingItemId, WeekdayId};

pub use store::ConfigStore;
pub use validate::{validate_patch, ValidatedPatch};

use validate::{
    clean_components, clean_list, clean_presets, clean_repos, clean_statuses, deploy_branches,
    is_valid_base_url, is_valid_model, is_valid_repo, is_valid_username, normalize_base_url, num,
    str_of, string_list, trim_slashes, unique,
};

pub const CONFIG_VERSION: u32 = 1;

pub const DEFAULT_JQL: &str =
    "assignee = currentUser() AND sprint IN openSprints() ORDER BY status DESC, updated DESC";
/// The default before 1.1.6: a config still holding it gets the new default.
pub const OLD_DEFAULT_JQL: &str =
    "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

pub const DEFAULT_GITLAB_URL: &str = "https://gitlab.com";
pub const DEFAULT_GITHUB_URL: &str = "https://github.com";
pub const DEFAULT_LINEARB_BOT: &str = "linearb-bot";
/// Editors "Mở trong IDE" can use.
pub const IDES: &[&str] = &["code", "cursor", "kiro", "default"];
pub const DEFAULT_WORKTREE_ROOT: &str = "~/.tg-dock/worktrees";

const DEFAULT_WORK_DAYS: [WeekdayId; 5] = [
    WeekdayId::Mon,
    WeekdayId::Tue,
    WeekdayId::Wed,
    WeekdayId::Thu,
    WeekdayId::Fri,
];

/// Headless arguments for Claude Code (`DEFAULT_AGENT.claude.args` in TaskPilot).
pub const DEFAULT_CLAUDE_ARGS: &[&str] = &[
    "-p",
    "{prompt}",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--max-turns",
    "40",
    "--allowedTools",
    "Read,Edit,Write,Glob,Grep,Bash(npm test:*),Bash(npm run test:*),Bash(npm run lint:*)",
    "--disallowedTools",
    "Bash(git push:*),Bash(git commit:*),Read(./.env),Read(./.env.*)",
];

/// Headless arguments for kiro-cli (`DEFAULT_AGENT.kiro.args` in TaskPilot).
pub const DEFAULT_KIRO_ARGS: &[&str] = &[
    "chat",
    "--no-interactive",
    "--trust-tools=read,write,grep,glob",
    "{prompt}",
];

pub const DEFAULT_CLAUDE_MODELS: &[&str] = &["sonnet", "opus", "haiku"];

fn owned(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum JiraDeployment {
    Cloud,
    Server,
}

/// Where the code lives. TG Dock works with one git host at a time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum GitHost {
    #[default]
    Gitlab,
    Github,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    Claude,
    Kiro,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct JiraConfig {
    pub deployment: JiraDeployment,
    /// Normalized: no trailing slash. Empty when not set.
    pub base_url: String,
    pub email: String,
    pub jql: String,
    pub max_results: u32,
    /// Jira statuses that mean a task can be tested ("Ready for test", "UAT testing").
    #[serde(default)]
    pub ready_for_test_statuses: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GitLabConfig {
    pub base_url: String,
    pub project_ids: Vec<String>,
    /// Group IDs or paths used to find MRs by Jira key.
    pub group_ids: Vec<String>,
    /// How many days back CRs looks for MRs (7–365). Fewer days read fewer pages.
    #[serde(default = "default_cr_history_days")]
    pub cr_history_days: u32,
}

pub const DEFAULT_CR_HISTORY_DAYS: u32 = 90;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GitHubConfig {
    /// https://github.com, or the web address of a GitHub Enterprise server. No trailing slash.
    pub base_url: String,
    /// "owner/repo" to load pull requests from; empty = every pull request I take part in.
    pub repos: Vec<String>,
    /// Show draft pull requests in To review.
    pub include_drafts: bool,
}

fn default_cr_history_days() -> u32 {
    DEFAULT_CR_HISTORY_DAYS
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SprintConfig {
    #[ts(type = "number | null")]
    pub board_id: Option<u64>,
    pub hours_per_day: f64,
    pub work_days: Vec<WeekdayId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CacheConfig {
    pub ttl_seconds: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DeployComponentConfig {
    pub name: String,
    /// GitLab project path, e.g. "bb/payment-service".
    pub project: String,
    pub tag_prefix: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// A saved "quick pick" of components in Deploy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DeployPreset {
    pub name: String,
    pub components: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DeployConfig {
    pub branches: Vec<String>,
    pub components: Vec<DeployComponentConfig>,
    pub presets: Vec<DeployPreset>,
    /// Run a failed job of a watched pipeline again on its own, up to this many times (0–3).
    #[serde(default)]
    pub auto_retry: u32,
    /// Stages (or job names) whose manual job TG Dock starts on its own once the pipeline reaches
    /// them, e.g. ["uat"]. Only for pipelines TG Dock watches.
    #[serde(default)]
    pub auto_run_stages: Vec<String>,
}

/// A local checkout and the GitLab project it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RepoLink {
    pub path: String,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ReviewConfig {
    /// GitLab username of the LinearB bot.
    pub linearb_bot: String,
    pub worktree_root: String,
    /// Editor "Mở trong IDE" uses: code, cursor, kiro, or "default" (the OS default app).
    pub ide: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeAgentConfig {
    /// Only editable in the file, never through the UI.
    pub command: String,
    pub args: Vec<String>,
    pub model: String,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct KiroAgentConfig {
    /// Only editable in the file, never through the UI.
    pub command: String,
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfig {
    #[serde(rename = "default")]
    #[ts(rename = "default")]
    pub default_agent: AgentKind,
    pub timeout_minutes: f64,
    /// Agents that may run at once (1–3).
    pub max_parallel: u32,
    pub claude: ClaudeAgentConfig,
    pub kiro: KiroAgentConfig,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UiConfig {
    pub theme: Theme,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SystemConfig {
    pub tray: bool,
    pub launch_at_login: bool,
    /// Background refresh of MR and LinearB, in minutes (1–120).
    pub poll_minutes: u32,
    /// Look for a new TG Dock version at start and every few hours.
    #[serde(default = "yes")]
    pub auto_update: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct NotifyConfig {
    pub linearb_new: bool,
    pub agent_done: bool,
    pub tag_pipeline_failed: bool,
    /// The pipeline of a tag tg-dock created (or of a job it ran) finished successfully.
    #[serde(default = "yes")]
    pub tag_pipeline_success: bool,
    /// That pipeline stopped at a manual job: someone has to press run.
    #[serde(default = "yes")]
    pub tag_pipeline_manual: bool,
    /// A new MR waits for my review, or someone assigned me an MR they opened.
    pub mr_review_new: bool,
    /// Someone approved or commented on an MR I opened or am assigned to.
    #[serde(default = "yes")]
    pub mr_activity: bool,
}

/// The whole `config.json`. Serializing it gives the file format; `from_value` reads it back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u32,
    /// The git host every code screen uses.
    #[serde(default)]
    pub git_host: GitHost,
    pub jira: JiraConfig,
    pub gitlab: GitLabConfig,
    #[serde(default = "default_github")]
    pub github: GitHubConfig,
    pub sprint: SprintConfig,
    pub cache: CacheConfig,
    pub deploy: DeployConfig,
    pub repos: Vec<RepoLink>,
    pub review: ReviewConfig,
    pub agent: AgentConfig,
    pub ui: UiConfig,
    pub system: SystemConfig,
    pub notify: NotifyConfig,
}

fn default_github() -> GitHubConfig {
    GitHubConfig {
        base_url: DEFAULT_GITHUB_URL.to_string(),
        repos: Vec::new(),
        include_drafts: false,
    }
}

impl Default for Config {
    fn default() -> Self {
        Config::from_value(&Value::Object(Map::new()))
    }
}

/// Value at a dotted path ("jira.baseUrl") in nested objects; `Null` when absent.
fn at<'a>(root: &'a Value, path: &str) -> &'a Value {
    static NULL: Value = Value::Null;
    path.split('.')
        .try_fold(root, |v, key| v.as_object().and_then(|m| m.get(key)))
        .unwrap_or(&NULL)
}

fn bool_or(v: &Value, fallback: bool) -> bool {
    v.as_bool().unwrap_or(fallback)
}

fn work_days(v: &Value) -> Vec<WeekdayId> {
    match v.as_array() {
        None => DEFAULT_WORK_DAYS.to_vec(),
        Some(items) => {
            let wanted: Vec<WeekdayId> = items
                .iter()
                .filter_map(|d| d.as_str().and_then(WeekdayId::parse))
                .collect();
            WeekdayId::ALL
                .into_iter()
                .filter(|d| wanted.contains(d))
                .collect()
        }
    }
}

fn positive_int(v: &Value) -> Option<u64> {
    let n = v.as_f64()?;
    (n.fract() == 0.0 && n > 0.0 && n <= 9_007_199_254_740_991.0).then_some(n as u64)
}

impl Config {
    /// Read leniently, like TaskPilot's `readConfig`: a key with a wrong type or value falls back
    /// to its default, numbers are clamped, the other keys are kept.
    pub fn from_value(v: &Value) -> Config {
        let get = |path: &str| at(v, path);

        let legacy_group = str_of(get("gitlab.groupId")).unwrap_or_default();
        let mut groups = clean_list(get("gitlab.groupIds"));
        groups.push(legacy_group);
        let group_ids = unique(
            groups
                .iter()
                .map(|g| trim_slashes(g))
                .filter(|g| !g.is_empty()),
        );

        let claude_models: Vec<String> = string_list(get("agent.claude.models"))
            .map(|l| l.into_iter().filter(|m| !m.is_empty()).collect())
            .unwrap_or_else(|| owned(DEFAULT_CLAUDE_MODELS));

        Config {
            version: CONFIG_VERSION,
            git_host: if get("gitHost").as_str() == Some("github") {
                GitHost::Github
            } else {
                GitHost::Gitlab
            },
            github: GitHubConfig {
                base_url: Some(normalize_base_url(get("github.baseUrl")))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| DEFAULT_GITHUB_URL.to_string()),
                repos: unique(
                    clean_list(get("github.repos"))
                        .iter()
                        .map(|r| trim_slashes(r))
                        .filter(|r| is_valid_repo(r)),
                ),
                include_drafts: bool_or(get("github.includeDrafts"), false),
            },
            jira: JiraConfig {
                deployment: if get("jira.deployment").as_str() == Some("server") {
                    JiraDeployment::Server
                } else {
                    JiraDeployment::Cloud
                },
                base_url: normalize_base_url(get("jira.baseUrl")),
                email: str_of(get("jira.email")).unwrap_or_default(),
                jql: str_of(get("jira.jql"))
                    .filter(|s| !s.is_empty() && s.trim() != OLD_DEFAULT_JQL)
                    .unwrap_or_else(|| DEFAULT_JQL.to_string()),
                max_results: num(get("jira.maxResults"), 50.0, 1.0, 1000.0).round() as u32,
                ready_for_test_statuses: clean_statuses(get("jira.readyForTestStatuses")),
            },
            gitlab: GitLabConfig {
                base_url: Some(normalize_base_url(get("gitlab.baseUrl")))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| DEFAULT_GITLAB_URL.to_string()),
                project_ids: clean_list(get("gitlab.projectIds")),
                group_ids,
                cr_history_days: num(
                    get("gitlab.crHistoryDays"),
                    DEFAULT_CR_HISTORY_DAYS as f64,
                    7.0,
                    365.0,
                )
                .round() as u32,
            },
            sprint: SprintConfig {
                board_id: positive_int(get("sprint.boardId")),
                hours_per_day: num(get("sprint.hoursPerDay"), 8.0, 0.5, 24.0),
                work_days: work_days(get("sprint.workDays")),
            },
            cache: CacheConfig {
                ttl_seconds: num(get("cache.ttlSeconds"), 300.0, 0.0, 86_400.0),
            },
            deploy: DeployConfig {
                branches: deploy_branches(get("deploy.branches")),
                components: clean_components(get("deploy.components")).unwrap_or_default(),
                presets: clean_presets(get("deploy.presets")).unwrap_or_default(),
                auto_retry: num(get("deploy.autoRetry"), 0.0, 0.0, 3.0).round() as u32,
                auto_run_stages: clean_list(get("deploy.autoRunStages")),
            },
            repos: clean_repos(get("repos")).unwrap_or_default(),
            review: ReviewConfig {
                linearb_bot: str_of(get("review.linearbBot"))
                    .filter(|s| is_valid_username(s))
                    .unwrap_or_else(|| DEFAULT_LINEARB_BOT.to_string()),
                worktree_root: str_of(get("review.worktreeRoot"))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| DEFAULT_WORKTREE_ROOT.to_string()),
                ide: str_of(get("review.ide"))
                    .filter(|s| IDES.contains(&s.as_str()))
                    .unwrap_or_else(|| "code".to_string()),
            },
            agent: AgentConfig {
                default_agent: if get("agent.default").as_str() == Some("kiro") {
                    AgentKind::Kiro
                } else {
                    AgentKind::Claude
                },
                timeout_minutes: num(get("agent.timeoutMinutes"), 20.0, 1.0, 120.0),
                max_parallel: num(get("agent.maxParallel"), 2.0, 1.0, 3.0).round() as u32,
                claude: ClaudeAgentConfig {
                    command: str_of(get("agent.claude.command"))
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "claude".to_string()),
                    args: string_list(get("agent.claude.args"))
                        .unwrap_or_else(|| owned(DEFAULT_CLAUDE_ARGS)),
                    model: str_of(get("agent.claude.model"))
                        .filter(|s| is_valid_model(s))
                        .unwrap_or_else(|| "sonnet".to_string()),
                    models: claude_models,
                },
                kiro: KiroAgentConfig {
                    command: str_of(get("agent.kiro.command"))
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "kiro-cli".to_string()),
                    args: string_list(get("agent.kiro.args"))
                        .unwrap_or_else(|| owned(DEFAULT_KIRO_ARGS)),
                },
            },
            ui: UiConfig {
                theme: match get("ui.theme").as_str() {
                    Some("light") => Theme::Light,
                    Some("dark") => Theme::Dark,
                    _ => Theme::System,
                },
            },
            system: SystemConfig {
                tray: bool_or(get("system.tray"), true),
                launch_at_login: bool_or(get("system.launchAtLogin"), false),
                poll_minutes: num(get("system.pollMinutes"), 10.0, 1.0, 120.0).round() as u32,
                auto_update: bool_or(get("system.autoUpdate"), true),
            },
            notify: NotifyConfig {
                linearb_new: bool_or(get("notify.linearbNew"), true),
                agent_done: bool_or(get("notify.agentDone"), true),
                tag_pipeline_failed: bool_or(get("notify.tagPipelineFailed"), true),
                tag_pipeline_success: bool_or(get("notify.tagPipelineSuccess"), true),
                tag_pipeline_manual: bool_or(get("notify.tagPipelineManual"), true),
                mr_review_new: bool_or(get("notify.mrReviewNew"), true),
                mr_activity: bool_or(get("notify.mrActivity"), true),
            },
        }
    }

    /// Apply values from `validate_patch` (dotted keys). Keys are set in the serialized form and
    /// the result is read back with `from_value`, so the same rules apply to both paths.
    pub fn apply(&mut self, values: &Map<String, Value>) {
        let mut root = serde_json::to_value(&*self).expect("config serializes");
        for (key, value) in values {
            let mut parts: Vec<&str> = key.split('.').collect();
            let Some(last) = parts.pop() else { continue };
            let mut node = &mut root;
            for part in parts {
                if !node.get(part).is_some_and(Value::is_object) {
                    node[part] = Value::Object(Map::new());
                }
                node = &mut node[part];
            }
            node[last] = value.clone();
        }
        *self = Config::from_value(&root);
    }
}

fn item(id: MissingItemId, label: &str, action: MissingAction) -> MissingItem {
    MissingItem {
        id,
        label: label.to_string(),
        action,
    }
}

/// Which tools are set up: a valid base URL and a token. Decides which screens show; a failed
/// connection does not change it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SetupFlags {
    pub jira: bool,
    /// The git host is GitLab and it is set up.
    pub gitlab: bool,
    /// The git host is GitHub and it is set up.
    #[serde(default)]
    pub github: bool,
}

pub fn setup_flags(
    config: &Config,
    has_jira_token: bool,
    has_gitlab_token: bool,
    has_github_token: bool,
) -> SetupFlags {
    SetupFlags {
        jira: has_jira_token && is_valid_base_url(&config.jira.base_url),
        gitlab: config.git_host == GitHost::Gitlab
            && has_gitlab_token
            && is_valid_base_url(&config.gitlab.base_url),
        github: config.git_host == GitHost::Github
            && has_github_token
            && is_valid_base_url(&config.github.base_url),
    }
}

pub fn jira_missing(config: &Config, has_token: bool) -> Vec<MissingItem> {
    let mut missing = Vec::new();
    if !is_valid_base_url(&config.jira.base_url) {
        missing.push(item(
            MissingItemId::JiraBaseUrl,
            "Base URL của Jira",
            MissingAction::OpenSettings,
        ));
    }
    let cloud = config.jira.deployment == JiraDeployment::Cloud;
    if cloud && config.jira.email.is_empty() {
        missing.push(item(
            MissingItemId::JiraEmail,
            "Email đăng nhập Jira (Cloud)",
            MissingAction::OpenSettings,
        ));
    }
    if !has_token {
        missing.push(item(
            MissingItemId::JiraToken,
            if cloud {
                "Jira API token"
            } else {
                "Jira Personal Access Token"
            },
            MissingAction::SetJiraToken,
        ));
    }
    missing
}

pub fn gitlab_missing(config: &Config, has_token: bool) -> Vec<MissingItem> {
    let mut missing = Vec::new();
    if !is_valid_base_url(&config.gitlab.base_url) {
        missing.push(item(
            MissingItemId::GitlabBaseUrl,
            "Base URL của GitLab",
            MissingAction::OpenSettings,
        ));
    }
    if !has_token {
        missing.push(item(
            MissingItemId::GitlabToken,
            "GitLab Personal Access Token",
            MissingAction::SetGitLabToken,
        ));
    }
    missing
}

pub fn github_missing(config: &Config, has_token: bool) -> Vec<MissingItem> {
    let mut missing = Vec::new();
    if !is_valid_base_url(&config.github.base_url) {
        missing.push(item(
            MissingItemId::GithubBaseUrl,
            "Địa chỉ GitHub",
            MissingAction::OpenSettings,
        ));
    }
    if !has_token {
        missing.push(item(
            MissingItemId::GithubToken,
            "GitHub Personal Access Token",
            MissingAction::SetGitHubToken,
        ));
    }
    missing
}

/// What the chosen git host still needs.
pub fn git_host_missing(config: &Config, has_gitlab: bool, has_github: bool) -> Vec<MissingItem> {
    match config.git_host {
        GitHost::Gitlab => gitlab_missing(config, has_gitlab),
        GitHost::Github => github_missing(config, has_github),
    }
}

pub fn sprint_missing(config: &Config, has_jira_token: bool) -> Vec<MissingItem> {
    let mut missing = jira_missing(config, has_jira_token);
    if config.sprint.board_id.is_none() {
        missing.push(item(
            MissingItemId::SprintBoardId,
            "ID của Jira board",
            MissingAction::OpenSettings,
        ));
    }
    missing
}

pub fn deploy_missing(config: &Config, has_gitlab_token: bool) -> Vec<MissingItem> {
    let mut missing = gitlab_missing(config, has_gitlab_token);
    if config.deploy.components.is_empty() {
        missing.push(item(
            MissingItemId::DeployComponents,
            "Danh sách thành phần deploy (tên, repo, tiền tố tag)",
            MissingAction::OpenSettings,
        ));
    }
    missing
}
