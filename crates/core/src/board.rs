//! Coordinates loading of each source: per-source cache with TTL, cancellation on refresh,
//! independent failures. Translated from `task-pilot/src/core/{boardService,cache}.ts`.
//!
//! API calls happen only when asked: `ensure` (screen shown, cache empty or stale) or `refresh`
//! (user pressed Refresh, or the background poll). Nothing here polls by itself.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDate, SecondsFormat, Utc};
use futures::future::{join_all, BoxFuture};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use crate::config::{
    deploy_missing, git_host_missing, github_missing, gitlab_missing, jira_missing, sprint_missing,
    Config, GitHost,
};
use crate::cr::{load_crs, CrData, CrLoadOptions};
use crate::github::pr::load_pull_requests;
use crate::github::GitHubClient;
use crate::gitlab::dashboard::{load_dashboard, LinkOptions};
use crate::gitlab::deploy::load_deploy_with_progress;
use crate::gitlab::linearb::load_linearb;
use crate::gitlab::mapper::map_push_event;
use crate::gitlab::mr::load_merge_requests;
use crate::gitlab::GitLabClient;
use crate::http::{other_ui_error, to_ui_error, Http, Log, RequestError, Transport};
use crate::jira::sprint::{load_sprint_report, SprintLoadOptions};
use crate::jira::tasks::load_jira_data;
use crate::jira::JiraClient;
use crate::models::{
    DeployData, GitLabData, JiraData, LinearbData, MergeRequestLists, MissingAction, MissingItem,
    MissingItemId, PushInfo, SourceId, SourceState, SourceStatus, SprintReport, UiError,
};

pub const ALL_SOURCES: [SourceId; 7] = [
    SourceId::Jira,
    SourceId::Gitlab,
    SourceId::Mr,
    SourceId::Linearb,
    SourceId::Sprint,
    SourceId::Deploy,
    SourceId::Cr,
];

pub use crate::secrets::TokenKind;

fn service_name(source: SourceId) -> &'static str {
    match source {
        SourceId::Jira | SourceId::Sprint => "Jira",
        _ => "GitLab",
    }
}

/// Loaded data of one source.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum SourceData {
    Jira(JiraData),
    Gitlab(GitLabData),
    Mr(MergeRequestLists),
    Linearb(LinearbData),
    Deploy(DeployData),
    Cr(CrData),
    /// `None` when the board has no active sprint.
    Sprint(Option<SprintReport>),
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardContext {
    pub jql: String,
    pub jira_host: String,
    pub gitlab_host: String,
}

/// Everything the UI shows, typed per source.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardState {
    pub jira: SourceState<JiraData>,
    pub gitlab: SourceState<GitLabData>,
    pub mr: SourceState<MergeRequestLists>,
    pub linearb: SourceState<LinearbData>,
    pub sprint: SourceState<Option<SprintReport>>,
    pub deploy: SourceState<DeployData>,
    pub cr: SourceState<CrData>,
    pub context: BoardContext,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceChange {
    pub source: SourceId,
    pub state: SourceState<SourceData>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum BoardEvent {
    /// A source changed state (loading, ready, error, idle, unconfigured).
    Source(Box<SourceChange>),
    /// A load failed (for logs / notifications).
    Error { source: SourceId, message: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ConnectionTarget {
    Jira,
    Gitlab,
    Github,
    Board,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConnectionCheck {
    pub target: ConnectionTarget,
    pub ok: bool,
    pub message: String,
    /// How long the check took.
    #[ts(type = "number")]
    pub elapsed_ms: u64,
}

pub type Clock = Arc<dyn Fn() -> DateTime<Utc> + Send + Sync>;

/// What the board needs from the app.
#[derive(Clone)]
pub struct BoardDeps {
    pub config: Arc<dyn Fn() -> Config + Send + Sync>,
    pub token: Arc<dyn Fn(TokenKind) -> Option<String> + Send + Sync>,
    pub transport: Arc<dyn Transport>,
    pub log: Log,
    pub on_event: Arc<dyn Fn(BoardEvent) + Send + Sync>,
    pub clock: Clock,
    pub timeout: Duration,
}

#[derive(Default)]
struct Slot {
    state: SourceState<SourceData>,
    cache: Option<(SourceData, DateTime<Utc>)>,
    in_flight: Option<(u64, CancellationToken)>,
}

#[derive(Default)]
struct Inner {
    slots: HashMap<SourceId, Slot>,
    generation: u64,
}

/// One per app. Cheap to clone (shared state).
#[derive(Clone)]
pub struct BoardService {
    deps: BoardDeps,
    inner: Arc<Mutex<Inner>>,
}

pub fn host_of(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_default()
}

fn iso(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn typed<T>(
    s: &SourceState<SourceData>,
    pick: impl Fn(&SourceData) -> Option<T>,
) -> SourceState<T> {
    SourceState {
        status: s.status,
        data: s.data.as_ref().and_then(pick),
        updated_at: s.updated_at.clone(),
        error: s.error.clone(),
        missing: s.missing.clone(),
    }
}

impl BoardService {
    pub fn new(deps: BoardDeps) -> Self {
        BoardService {
            deps,
            inner: Arc::new(Mutex::new(Inner::default())),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().expect("board lock")
    }

    pub fn config(&self) -> Config {
        (self.deps.config)()
    }

    fn log(&self, message: &str) {
        (self.deps.log)(message)
    }

    pub fn source_state(&self, source: SourceId) -> SourceState<SourceData> {
        self.lock()
            .slots
            .get(&source)
            .map(|s| s.state.clone())
            .unwrap_or_default()
    }

    pub fn state(&self) -> BoardState {
        let config = self.config();
        let inner = self.lock();
        let get = |s: SourceId| {
            inner
                .slots
                .get(&s)
                .map(|slot| slot.state.clone())
                .unwrap_or_default()
        };
        BoardState {
            jira: typed(&get(SourceId::Jira), |d| {
                if let SourceData::Jira(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            gitlab: typed(&get(SourceId::Gitlab), |d| {
                if let SourceData::Gitlab(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            mr: typed(&get(SourceId::Mr), |d| {
                if let SourceData::Mr(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            linearb: typed(&get(SourceId::Linearb), |d| {
                if let SourceData::Linearb(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            sprint: typed(&get(SourceId::Sprint), |d| {
                if let SourceData::Sprint(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            deploy: typed(&get(SourceId::Deploy), |d| {
                if let SourceData::Deploy(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            cr: typed(&get(SourceId::Cr), |d| {
                if let SourceData::Cr(x) = d {
                    Some(x.clone())
                } else {
                    None
                }
            }),
            context: BoardContext {
                jql: config.jira.jql.clone(),
                jira_host: host_of(&config.jira.base_url),
                gitlab_host: host_of(&config.gitlab.base_url),
            },
        }
    }

    /// Sources the user has looked at since the last reset (anything not idle).
    pub fn active_sources(&self) -> Vec<SourceId> {
        let inner = self.lock();
        ALL_SOURCES
            .into_iter()
            .filter(|s| {
                inner
                    .slots
                    .get(s)
                    .is_some_and(|slot| slot.state.status != SourceStatus::Idle)
            })
            .collect()
    }

    fn set_state(&self, source: SourceId, state: SourceState<SourceData>) {
        self.lock().slots.entry(source).or_default().state = state.clone();
        (self.deps.on_event)(BoardEvent::Source(Box::new(SourceChange { source, state })));
    }

    /// Load sources whose cache is empty or older than the TTL. Fresh or in-flight sources are
    /// left alone.
    pub async fn ensure(&self, sources: &[SourceId]) {
        let ttl = Duration::from_secs_f64(self.config().cache.ttl_seconds.max(0.0));
        join_all(sources.iter().map(|&s| self.ensure_one(s, ttl))).await;
    }

    async fn ensure_one(&self, source: SourceId, ttl: Duration) {
        let fresh = {
            let inner = self.lock();
            let slot = inner.slots.get(&source);
            if slot.is_some_and(|s| s.in_flight.is_some()) {
                return;
            }
            let now = (self.deps.clock)();
            slot.and_then(|s| s.cache.clone()).filter(|(_, at)| {
                !ttl.is_zero() && (now - *at).to_std().map(|age| age < ttl).unwrap_or(true)
            })
        };
        match fresh {
            Some((data, at)) => {
                if self.source_state(source).status != SourceStatus::Ready {
                    self.set_state(
                        source,
                        SourceState {
                            status: SourceStatus::Ready,
                            data: Some(data),
                            updated_at: Some(iso(at)),
                            ..Default::default()
                        },
                    );
                }
            }
            None => self.load(source).await,
        }
    }

    /// Reload ignoring the cache. Cancels requests already in flight for those sources.
    pub async fn refresh(&self, sources: &[SourceId]) {
        join_all(sources.iter().map(|&s| self.load(s))).await;
    }

    /// Drop cached data (settings or token changed). Returns the sources that were in use.
    pub fn invalidate(&self, sources: &[SourceId]) -> Vec<SourceId> {
        let mut active = Vec::new();
        {
            let mut inner = self.lock();
            for s in sources {
                let slot = inner.slots.entry(*s).or_default();
                if slot.state.status != SourceStatus::Idle {
                    active.push(*s);
                }
                if let Some((_, token)) = slot.in_flight.take() {
                    token.cancel();
                }
                slot.cache = None;
            }
        }
        for s in sources {
            self.set_state(*s, SourceState::default());
        }
        active
    }

    /// Cancel everything in flight (app exit).
    pub fn dispose(&self) {
        let mut inner = self.lock();
        for slot in inner.slots.values_mut() {
            if let Some((_, token)) = slot.in_flight.take() {
                token.cancel();
            }
        }
    }

    fn has_token(&self, kind: TokenKind) -> bool {
        (self.deps.token)(kind).is_some_and(|t| !t.trim().is_empty())
    }

    /// Settings or tokens a source still needs.
    pub fn missing(&self, source: SourceId, config: &Config) -> Vec<MissingItem> {
        match source {
            SourceId::Jira => jira_missing(config, self.has_token(TokenKind::Jira)),
            SourceId::Sprint => sprint_missing(config, self.has_token(TokenKind::Jira)),
            SourceId::Mr => git_host_missing(
                config,
                self.has_token(TokenKind::Gitlab),
                self.has_token(TokenKind::Github),
            ),
            // GitLab-only sources stay off while the git host is GitHub.
            SourceId::Gitlab | SourceId::Linearb | SourceId::Cr | SourceId::Deploy
                if config.git_host == GitHost::Github =>
            {
                vec![MissingItem {
                    id: MissingItemId::GitlabBaseUrl,
                    label: "GitLab (git host đang là GitHub)".to_string(),
                    action: MissingAction::OpenSettings,
                }]
            }
            // The LinearB bot always has a name (config falls back to the default).
            SourceId::Gitlab | SourceId::Linearb | SourceId::Cr => {
                gitlab_missing(config, self.has_token(TokenKind::Gitlab))
            }
            SourceId::Deploy => deploy_missing(config, self.has_token(TokenKind::Gitlab)),
        }
    }

    async fn load(&self, source: SourceId) {
        let (generation, cancel) = {
            let mut inner = self.lock();
            inner.generation += 1;
            let generation = inner.generation;
            let slot = inner.slots.entry(source).or_default();
            if let Some((_, old)) = slot.in_flight.take() {
                old.cancel();
            }
            let cancel = CancellationToken::new();
            slot.in_flight = Some((generation, cancel.clone()));
            (generation, cancel)
        };
        let current = |this: &Self| {
            this.lock()
                .slots
                .get(&source)
                .and_then(|s| s.in_flight.as_ref())
                .is_some_and(|(g, _)| *g == generation)
        };

        let config = self.config();
        let missing = self.missing(source, &config);
        if !missing.is_empty() {
            {
                let mut inner = self.lock();
                let slot = inner.slots.entry(source).or_default();
                slot.cache = None;
                slot.in_flight = None;
            }
            self.set_state(
                source,
                SourceState {
                    status: SourceStatus::Unconfigured,
                    missing: Some(missing),
                    ..Default::default()
                },
            );
            return;
        }

        let previous = self.lock().slots.get(&source).and_then(|s| s.cache.clone());
        // On a first load there is nothing to show, so long lists show as they arrive. With old
        // data on screen, it stays until the new data is complete (a half list would flicker).
        let first_load = previous.is_none();
        self.set_state(
            source,
            SourceState {
                status: SourceStatus::Loading,
                updated_at: previous.as_ref().map(|(_, at)| iso(*at)),
                data: previous.map(|(d, _)| d),
                ..Default::default()
            },
        );

        let progress = |data: SourceData| {
            if first_load && !cancel.is_cancelled() && current(self) {
                self.set_state(
                    source,
                    SourceState {
                        status: SourceStatus::Loading,
                        data: Some(data),
                        ..Default::default()
                    },
                );
            }
        };
        let result = self.fetch_source(source, &config, &cancel, &progress).await;
        if cancel.is_cancelled() || !current(self) {
            return;
        }
        let state = match result {
            Ok(data) => {
                let at = (self.deps.clock)();
                self.lock().slots.entry(source).or_default().cache = Some((data.clone(), at));
                SourceState {
                    status: SourceStatus::Ready,
                    data: Some(data),
                    updated_at: Some(iso(at)),
                    ..Default::default()
                }
            }
            Err(e) if e.is_cancelled() => return,
            Err(e) => {
                let error = to_ui_error(&e, service_name(source), self.deps.timeout);
                self.log(&format!("[{}] {}", source_name(source), error.message));
                (self.deps.on_event)(BoardEvent::Error {
                    source,
                    message: error.message.clone(),
                });
                SourceState {
                    status: SourceStatus::Error,
                    error: Some(error),
                    ..Default::default()
                }
            }
        };
        {
            let mut inner = self.lock();
            let slot = inner.slots.entry(source).or_default();
            if slot
                .in_flight
                .as_ref()
                .is_some_and(|(g, _)| *g == generation)
            {
                slot.in_flight = None;
            }
        }
        self.set_state(source, state);
    }

    fn http(&self) -> Http {
        Http::new(self.deps.transport.clone())
            .with_timeout(self.deps.timeout)
            .with_log(self.deps.log.clone())
    }

    pub fn jira_client(&self, config: &Config) -> JiraClient {
        let token = (self.deps.token)(TokenKind::Jira).unwrap_or_default();
        JiraClient::new(
            self.http(),
            config.jira.deployment,
            &config.jira.base_url,
            &config.jira.email,
            &token,
        )
    }

    pub fn gitlab_client(&self, config: &Config) -> GitLabClient {
        let token = (self.deps.token)(TokenKind::Gitlab).unwrap_or_default();
        GitLabClient::new(self.http(), &config.gitlab.base_url, &token)
    }

    pub fn github_client(&self, config: &Config) -> GitHubClient {
        let token = (self.deps.token)(TokenKind::Github).unwrap_or_default();
        GitHubClient::new(self.http(), &config.github.base_url, &token)
    }

    /// A GitHub client for write actions; an error when GitHub is not configured.
    pub fn github_for_actions(&self) -> Result<GitHubClient, UiError> {
        let config = self.config();
        let missing = github_missing(&config, self.has_token(TokenKind::Github));
        if !missing.is_empty() {
            return Err(not_configured("GitHub", &missing));
        }
        Ok(self.github_client(&config))
    }

    /// A GitLab client for write actions; an error when GitLab is not configured.
    pub fn gitlab_for_actions(&self) -> Result<GitLabClient, UiError> {
        let config = self.config();
        let missing = gitlab_missing(&config, self.has_token(TokenKind::Gitlab));
        if !missing.is_empty() {
            return Err(not_configured("GitLab", &missing));
        }
        Ok(self.gitlab_client(&config))
    }

    pub fn jira_for_actions(&self) -> Result<JiraClient, UiError> {
        let config = self.config();
        let missing = jira_missing(&config, self.has_token(TokenKind::Jira));
        if !missing.is_empty() {
            return Err(not_configured("Jira", &missing));
        }
        Ok(self.jira_client(&config))
    }

    pub fn timeout(&self) -> Duration {
        self.deps.timeout
    }

    async fn fetch_source(
        &self,
        source: SourceId,
        config: &Config,
        cancel: &CancellationToken,
        progress: &(dyn Fn(SourceData) + Send + Sync),
    ) -> Result<SourceData, RequestError> {
        let log = self.deps.log.clone();
        let prefixed: Log = Arc::new(move |m: &str| log(&format!("[{}] {m}", source_name(source))));
        match source {
            SourceId::Jira => {
                let client = self.jira_client(config);
                Ok(SourceData::Jira(
                    load_jira_data(
                        &client,
                        &config.jira.jql,
                        config.jira.max_results as usize,
                        cancel,
                        Some(&prefixed),
                    )
                    .await?,
                ))
            }
            SourceId::Gitlab => {
                let client = self.gitlab_client(config);
                let options = LinkOptions {
                    group_ids: config.gitlab.group_ids.clone(),
                    project_ids: config.gitlab.project_ids.clone(),
                    now: Some((self.deps.clock)()),
                };
                Ok(SourceData::Gitlab(
                    load_dashboard(&client, &options, cancel, Some(&prefixed)).await?,
                ))
            }
            SourceId::Mr if config.git_host == GitHost::Github => Ok(SourceData::Mr(
                load_pull_requests(
                    &self.github_client(config),
                    &config.github.repos,
                    config.github.include_drafts,
                    cancel,
                    Some(&prefixed),
                )
                .await?,
            )),
            SourceId::Mr => Ok(SourceData::Mr(
                load_merge_requests(&self.gitlab_client(config), cancel, Some(&prefixed)).await?,
            )),
            SourceId::Linearb => Ok(SourceData::Linearb(
                load_linearb(
                    &self.gitlab_client(config),
                    &config.review.linearb_bot,
                    cancel,
                )
                .await?,
            )),
            SourceId::Deploy => Ok(SourceData::Deploy(
                load_deploy_with_progress(
                    &self.gitlab_client(config),
                    &config.deploy.components,
                    &config.deploy.branches,
                    cancel,
                    &|partial| progress(SourceData::Deploy(partial)),
                )
                .await?,
            )),
            SourceId::Cr => {
                // Jira only adds titles and sprints: CRs still show from GitLab without it.
                let jira = jira_missing(config, self.has_token(TokenKind::Jira))
                    .is_empty()
                    .then(|| self.jira_client(config));
                let options = CrLoadOptions {
                    group_ids: &config.gitlab.group_ids,
                    project_ids: &config.gitlab.project_ids,
                    jira: jira.as_ref(),
                    board_id: config.sprint.board_id,
                    jira_base_url: &config.jira.base_url,
                    now: (self.deps.clock)(),
                    history_days: config.gitlab.cr_history_days,
                };
                Ok(SourceData::Cr(
                    load_crs(&self.gitlab_client(config), &options, cancel).await?,
                ))
            }
            SourceId::Sprint => {
                let client = self.jira_client(config);
                // FTE needs my GitLab pushes; without GitLab the sprint still shows hours.
                let gitlab = (config.git_host == GitHost::Gitlab
                    && gitlab_missing(config, self.has_token(TokenKind::Gitlab)).is_empty())
                .then(|| self.gitlab_client(config));
                let pushes = gitlab.as_ref().map(|g| {
                    move |after: NaiveDate| -> BoxFuture<'_, Result<Vec<PushInfo>, RequestError>> {
                        Box::pin(async move {
                            let raw = g
                                .push_events(&after.format("%Y-%m-%d").to_string(), cancel)
                                .await?;
                            Ok(raw.iter().filter_map(map_push_event).collect())
                        })
                    }
                });
                let options = SprintLoadOptions {
                    board_id: config.sprint.board_id.unwrap_or_default(),
                    hours_per_day: config.sprint.hours_per_day,
                    work_days: &config.sprint.work_days,
                    load_pushes: pushes.as_ref().map(|f| f as _),
                    now: (self.deps.clock)().with_timezone(&Local),
                    cancel,
                    log: Some(&prefixed),
                };
                Ok(SourceData::Sprint(
                    load_sprint_report(&client, options).await?,
                ))
            }
        }
    }

    /// Check each connection with one cheap authenticated call, timing each.
    pub async fn test_connection(&self) -> Vec<ConnectionCheck> {
        let config = self.config();
        let cancel = CancellationToken::new();
        let jira_gaps = jira_missing(&config, self.has_token(TokenKind::Jira));
        let github_host = config.git_host == GitHost::Github;
        let gitlab_gaps = git_host_missing(
            &config,
            self.has_token(TokenKind::Gitlab),
            self.has_token(TokenKind::Github),
        );
        let board_gaps = if config.sprint.board_id.is_none() {
            sprint_missing(&config, true)
        } else {
            jira_gaps.clone()
        };
        let jira = self.jira_client(&config);
        let gitlab = self.gitlab_client(&config);
        let github = self.github_client(&config);
        let timeout = self.deps.timeout;
        let board_id = config.sprint.board_id.unwrap_or_default();
        let (a, b, c) = tokio::join!(
            check(
                timeout,
                ConnectionTarget::Jira,
                jira_gaps,
                Box::pin(async {
                    let me = jira.myself(&cancel).await?;
                    Ok(
                        match me
                            .get("displayName")
                            .and_then(|n| n.as_str())
                            .filter(|n| !n.is_empty())
                        {
                            Some(name) => format!("Kết nối được, đăng nhập là {name}."),
                            None => "Kết nối được.".to_string(),
                        },
                    )
                })
            ),
            check(
                timeout,
                if github_host {
                    ConnectionTarget::Github
                } else {
                    ConnectionTarget::Gitlab
                },
                gitlab_gaps,
                Box::pin(async {
                    let (me, key) = if github_host {
                        (github.current_user(&cancel).await?, "login")
                    } else {
                        (gitlab.current_user(&cancel).await?, "username")
                    };
                    Ok(format!(
                        "Kết nối được, đăng nhập là @{}.",
                        me.get(key).and_then(|n| n.as_str()).unwrap_or("?")
                    ))
                })
            ),
            check(
                timeout,
                ConnectionTarget::Board,
                board_gaps,
                Box::pin(async {
                    let (board, sprints) = tokio::try_join!(
                        jira.board(board_id, &cancel),
                        jira.active_sprints(board_id, &cancel)
                    )?;
                    let name = board.get("name").and_then(|n| n.as_str()).unwrap_or("?");
                    Ok(
                        match sprints
                            .first()
                            .and_then(|s| s.get("name"))
                            .and_then(|n| n.as_str())
                        {
                            Some(sprint) => {
                                format!("Board \"{name}\", sprint đang chạy: {sprint}.")
                            }
                            None => format!("Board \"{name}\" hiện không có sprint nào đang chạy."),
                        },
                    )
                })
            ),
        );
        vec![a, b, c]
    }
}

async fn check(
    timeout: Duration,
    target: ConnectionTarget,
    missing: Vec<MissingItem>,
    run: BoxFuture<'_, Result<String, RequestError>>,
) -> ConnectionCheck {
    let started = Instant::now();
    let (ok, message) = if !missing.is_empty() {
        (
            false,
            format!(
                "Chưa cấu hình: {}.",
                missing
                    .iter()
                    .map(|m| m.label.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        )
    } else {
        match run.await {
            Ok(m) => (true, m),
            Err(e) => (
                false,
                to_ui_error(
                    &e,
                    match target {
                        ConnectionTarget::Gitlab => "GitLab",
                        ConnectionTarget::Github => "GitHub",
                        _ => "Jira",
                    },
                    timeout,
                )
                .message,
            ),
        }
    };
    ConnectionCheck {
        target,
        ok,
        message,
        elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

fn not_configured(service: &str, missing: &[MissingItem]) -> UiError {
    let mut e = other_ui_error(service, "");
    e.kind = crate::models::UiErrorKind::Config;
    e.message = format!(
        "Chưa cấu hình {service}: {}.",
        missing
            .iter()
            .map(|m| m.label.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    );
    e
}

pub fn source_name(source: SourceId) -> &'static str {
    match source {
        SourceId::Jira => "jira",
        SourceId::Gitlab => "gitlab",
        SourceId::Mr => "mr",
        SourceId::Linearb => "linearb",
        SourceId::Sprint => "sprint",
        SourceId::Deploy => "deploy",
        SourceId::Cr => "cr",
    }
}
