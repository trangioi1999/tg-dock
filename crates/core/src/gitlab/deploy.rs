//! Deploy tags (spec §6.6): latest version tag per component, branch heads and how far they are
//! ahead, the tag pipeline's stages, creating the next tag (one or a batch) and running jobs.
//! Translated from `task-pilot/src/sources/gitlab/deploy.ts`, plus `ahead` and batches.

use futures::stream::{self, StreamExt};
use serde::Serialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use super::mapper::{job_action, map_pipeline_ref, map_stages, redeploy_action, st, string, uint};
use super::GitLabClient;
use crate::config::DeployComponentConfig;
use crate::http::{to_ui_error, RequestError};
use crate::models::{
    BatchTagPlan, BranchAhead, Bump, DeployBranch, DeployComponent, DeployData, DeployStage,
    EnvDeploy, JobAction, JobPlan, SkippedComponent, TagPlan, TagResult, UiError, UiErrorKind,
    VersionTag,
};
use crate::semver::{latest_tag, next_tag, parse_tag_version, tag_prefixes, LatestTag};

/// Components loaded at the same time. Each makes up to ~3 requests at once, so this keeps
/// a big backend (100 services) fast without flooding GitLab.
pub const COMPONENT_CONCURRENCY: usize = 8;
/// `ahead` above this shows as "99+".
pub const AHEAD_CAP: u32 = 100;

const ICONS: [&str; 8] = [
    "box", "card", "cloud", "server", "database", "shield", "bolt", "globe",
];
const COLORS: [&str; 8] = [
    "#2F6BFF", "#E2621F", "#0E8F86", "#12A06A", "#6D4FD0", "#C2410C", "#0369A1", "#BE185D",
];

fn name_hash(name: &str) -> usize {
    name.bytes()
        .fold(0usize, |h, b| h.wrapping_mul(31).wrapping_add(b as usize))
}

/// Icon when the config sets none: stable for a name.
pub fn default_icon(name: &str) -> &'static str {
    ICONS[name_hash(name) % ICONS.len()]
}

pub fn default_color(name: &str) -> &'static str {
    COLORS[name_hash(name) % COLORS.len()]
}

/// GitLab group of a project path: every segment but the last ("" for a numeric ID).
pub fn group_of(project: &str) -> String {
    project
        .rsplit_once('/')
        .map(|(g, _)| g.to_string())
        .unwrap_or_default()
}

fn base_component(c: &DeployComponentConfig) -> DeployComponent {
    DeployComponent {
        name: c.name.clone(),
        project: c.project.clone(),
        tag_prefix: c.tag_prefix.clone(),
        group: group_of(&c.project),
        icon: c
            .icon
            .clone()
            .filter(|i| !i.is_empty())
            .unwrap_or_else(|| default_icon(&c.name).to_string()),
        color: c
            .color
            .clone()
            .filter(|i| !i.is_empty())
            .unwrap_or_else(|| default_color(&c.name).to_string()),
        latest_tag: None,
        latest_version: None,
        latest_at: None,
        pipeline: None,
        stages: None,
        branches: Vec::new(),
        ahead: Vec::new(),
        error: None,
    }
}

fn tag_names(tags: &[Value]) -> impl Iterator<Item = &str> {
    tags.iter().filter_map(|t| st(t, "name"))
}

fn latest_of(tags: &[Value], prefix: &str) -> Option<LatestTag> {
    latest_tag(tag_names(tags), prefix)
}

fn map_branch(name: &str, raw: &Value) -> DeployBranch {
    let commit = raw.get("commit").cloned().unwrap_or(Value::Null);
    let sha = string(&commit, "id");
    DeployBranch {
        name: name.to_string(),
        short_sha: Some(
            st(&commit, "short_id")
                .map(str::to_string)
                .unwrap_or_else(|| sha.chars().take(8).collect()),
        ),
        sha: Some(sha),
        title: st(&commit, "title").map(str::to_string),
        committed_at: st(&commit, "committed_date").map(str::to_string),
        missing: None,
    }
}

/// Load every component (a few at a time); one failing component keeps its error row.
pub async fn load_deploy(
    client: &GitLabClient,
    components: &[DeployComponentConfig],
    branches: &[String],
    cancel: &CancellationToken,
) -> Result<DeployData, RequestError> {
    load_deploy_with_progress(client, components, branches, cancel, &|_| {}).await
}

/// [`load_deploy`], handing over the rows loaded so far (in config order) after every few
/// components, so a long list can show while the rest loads.
pub async fn load_deploy_with_progress(
    client: &GitLabClient,
    components: &[DeployComponentConfig],
    branches: &[String],
    cancel: &CancellationToken,
    progress: &(dyn Fn(DeployData) + Send + Sync),
) -> Result<DeployData, RequestError> {
    let mut rows = stream::iter(components.to_vec())
        .map(|c| async move { load_component(client, &c, branches, cancel).await })
        .buffered(COMPONENT_CONCURRENCY);
    let mut done: Vec<DeployComponent> = Vec::with_capacity(components.len());
    while let Some(row) = rows.next().await {
        done.push(row?);
        if done.len().is_multiple_of(COMPONENT_CONCURRENCY) && done.len() < components.len() {
            progress(DeployData {
                components: done.clone(),
            });
        }
    }
    Ok(DeployData { components: done })
}

async fn load_component(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    branch_names: &[String],
    cancel: &CancellationToken,
) -> Result<DeployComponent, RequestError> {
    let mut row = base_component(c);
    match fill_component(client, c, branch_names, cancel, &mut row).await {
        Ok(()) => Ok(row),
        Err(e) if e.is_cancelled() => Err(e),
        Err(e) => {
            row.branches = branch_names
                .iter()
                .map(|n| DeployBranch {
                    name: n.clone(),
                    ..Default::default()
                })
                .collect();
            row.ahead = Vec::new();
            row.error = Some(to_ui_error(
                &e,
                &format!("GitLab ({})", c.project),
                client.http().timeout(),
            ));
            Ok(row)
        }
    }
}

async fn fill_component(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    branch_names: &[String],
    cancel: &CancellationToken,
    row: &mut DeployComponent,
) -> Result<(), RequestError> {
    let (tags, branches) = tokio::try_join!(
        client.version_tags(&c.project, &c.tag_prefix, cancel),
        load_branches(client, &c.project, branch_names, cancel)
    )?;
    let latest = latest_of(&tags, &c.tag_prefix);
    let raw_tag = latest
        .as_ref()
        .and_then(|l| tags.iter().find(|t| st(t, "name") == Some(&l.tag)));
    let tag_commit = raw_tag.and_then(|t| t.get("commit"));
    let tag_sha = tag_commit.and_then(|c| st(c, "id")).map(str::to_string);
    // The tag's pipeline and how far each branch is ahead do not depend on each other.
    let tag_pipeline = async {
        let Some(l) = &latest else {
            return Ok((None, None));
        };
        let pipelines = client.pipelines_for_ref(&c.project, &l.tag, cancel).await?;
        match pipelines.first() {
            Some(p) => Ok((
                Some(map_pipeline_ref(p)),
                load_stages(client, &c.project, uint(p, "id"), cancel).await?,
            )),
            None => Ok((None, None)),
        }
    };
    let ((pipeline, stages), ahead) = tokio::try_join!(
        tag_pipeline,
        load_ahead(
            client,
            &c.project,
            latest.as_ref().map(|l| l.tag.as_str()),
            tag_sha.as_deref(),
            &branches,
            cancel,
        )
    )?;
    row.pipeline = pipeline;
    row.stages = stages;
    row.ahead = ahead;
    row.latest_at = tag_commit
        .and_then(|c| st(c, "created_at").or_else(|| st(c, "committed_date")))
        .map(str::to_string);
    row.latest_tag = latest.as_ref().map(|l| l.tag.clone());
    row.latest_version = latest.map(|l| l.version);
    row.branches = branches;
    Ok(())
}

/// Stages of the latest pipeline of `tag` (for automation); `None` when there is no pipeline.
pub async fn tag_pipeline_stages(
    client: &GitLabClient,
    project: &str,
    tag: &str,
    cancel: &CancellationToken,
) -> Result<Option<Vec<DeployStage>>, RequestError> {
    let pipelines = client.pipelines_for_ref(project, tag, cancel).await?;
    let Some(id) = pipelines.first().map(|p| uint(p, "id")) else {
        return Ok(None);
    };
    let jobs = client.pipeline_jobs(project, id, cancel).await?;
    Ok(Some(map_stages(&jobs)))
}

// Stages are extra detail: without them the row still shows the pipeline's overall status.
async fn load_stages(
    client: &GitLabClient,
    project: &str,
    pipeline_id: u64,
    cancel: &CancellationToken,
) -> Result<Option<Vec<DeployStage>>, RequestError> {
    match client.pipeline_jobs(project, pipeline_id, cancel).await {
        Ok(jobs) => Ok(Some(map_stages(&jobs))),
        Err(e) if e.is_cancelled() => Err(e),
        Err(_) => Ok(None),
    }
}

async fn load_branches(
    client: &GitLabClient,
    project: &str,
    names: &[String],
    cancel: &CancellationToken,
) -> Result<Vec<DeployBranch>, RequestError> {
    let all = futures::future::join_all(names.iter().map(|name| async move {
        match client.branch(project, name, cancel).await {
            Ok(raw) => Ok(map_branch(name, &raw)),
            Err(e) if e.status() == Some(404) => Ok(DeployBranch {
                name: name.clone(),
                missing: Some(true),
                ..Default::default()
            }),
            Err(e) => Err(e),
        }
    }))
    .await;
    all.into_iter().collect()
}

/// Commits each existing branch has beyond the latest tag. Without a tag every branch counts as
/// having new work (1). A failed compare leaves that branch out (best effort).
async fn load_ahead(
    client: &GitLabClient,
    project: &str,
    tag: Option<&str>,
    tag_sha: Option<&str>,
    branches: &[DeployBranch],
    cancel: &CancellationToken,
) -> Result<Vec<BranchAhead>, RequestError> {
    // Every branch at once.
    let counts =
        futures::future::join_all(branches.iter().filter(|b| b.missing != Some(true)).map(
            |b| async move {
                let commits = match (tag, b.sha.as_deref()) {
                    (None, _) => Some(1),
                    (Some(_), Some(sha)) if Some(sha) == tag_sha => Some(0),
                    (Some(tag), _) => match client.compare(project, tag, &b.name, cancel).await {
                        Ok(v) => Some(
                            v.get("commits")
                                .and_then(Value::as_array)
                                .map_or(0, |c| c.len() as u32)
                                .min(AHEAD_CAP),
                        ),
                        Err(e) if e.is_cancelled() => return Err(e),
                        Err(_) => None,
                    },
                };
                Ok(commits.map(|commits| BranchAhead {
                    branch: b.name.clone(),
                    commits,
                }))
            },
        ))
        .await;
    counts.into_iter().filter_map(Result::transpose).collect()
}

// ---------------------------------------------------------------------------
// Plans and writes
// ---------------------------------------------------------------------------

/// A refused plan (state changed, not allowed) or a GitLab failure.
#[derive(Debug)]
pub enum DeployError {
    Refused(String),
    Request(RequestError),
}

impl From<RequestError> for DeployError {
    fn from(e: RequestError) -> Self {
        DeployError::Request(e)
    }
}

impl DeployError {
    pub fn to_ui(&self, client: &GitLabClient, project: &str) -> UiError {
        match self {
            DeployError::Refused(message) => UiError {
                kind: UiErrorKind::Conflict,
                message: message.clone(),
                status: None,
                retry_after_seconds: None,
            },
            DeployError::Request(e) => {
                to_ui_error(e, &format!("GitLab ({project})"), client.http().timeout())
            }
        }
    }
}

impl std::fmt::Display for DeployError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DeployError::Refused(m) => f.write_str(m),
            DeployError::Request(e) => write!(f, "{e}"),
        }
    }
}

fn short(sha: &str) -> String {
    sha.chars().take(8).collect()
}

/// Work out the next tag from what GitLab says right now (never from what the UI sent).
pub async fn plan_tag(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    branch: &str,
    bump: Bump,
    cancel: &CancellationToken,
) -> Result<TagPlan, DeployError> {
    let (tags, head) = tokio::try_join!(
        client.version_tags(&c.project, &c.tag_prefix, cancel),
        client.branch(&c.project, branch, cancel)
    )?;
    let latest = latest_of(&tags, &c.tag_prefix);
    let commit = head.get("commit").cloned().unwrap_or(Value::Null);
    let sha = string(&commit, "id");
    Ok(TagPlan {
        component: c.name.clone(),
        project: c.project.clone(),
        tag_prefix: c.tag_prefix.clone(),
        branch: branch.to_string(),
        short_sha: st(&commit, "short_id")
            .map(str::to_string)
            .unwrap_or_else(|| short(&sha)),
        sha,
        commit_title: string(&commit, "title"),
        previous_tag: latest.as_ref().map(|l| l.tag.clone()),
        tag_name: next_tag(&c.tag_prefix, latest.map(|l| l.version), bump),
    })
}

pub fn tag_message(plan: &TagPlan) -> String {
    format!("Deploy {} from {}", plan.tag_name, plan.branch)
}

/// Create the planned tag after checking that nobody made a newer tag and the branch did not move.
pub async fn create_planned_tag(client: &GitLabClient, plan: &TagPlan) -> Result<(), DeployError> {
    let cancel = CancellationToken::new();
    let (tags, head) = tokio::try_join!(
        client.version_tags(&plan.project, &plan.tag_prefix, &cancel),
        client.branch(&plan.project, &plan.branch, &cancel)
    )?;
    let latest = latest_of(&tags, &plan.tag_prefix).map(|l| l.tag);
    if latest != plan.previous_tag {
        return Err(DeployError::Refused(format!(
            "Tag mới nhất vừa đổi thành {}; chưa tạo {}. Hãy làm mới và thử lại.",
            latest.as_deref().unwrap_or("(không có)"),
            plan.tag_name
        )));
    }
    let head_sha = head
        .get("commit")
        .map(|c| string(c, "id"))
        .unwrap_or_default();
    if head_sha != plan.sha {
        return Err(DeployError::Refused(format!(
            "Nhánh {} vừa có commit mới ({}); chưa tạo {}. Hãy làm mới và thử lại.",
            plan.branch,
            short(&head_sha),
            plan.tag_name
        )));
    }
    client
        .create_tag(&plan.project, &plan.tag_name, &plan.sha, &tag_message(plan))
        .await?;
    Ok(())
}

/// Plan tags for several components on one branch. Components that cannot or need not get a tag
/// are skipped with a reason; nothing here fails the whole batch except cancellation.
pub async fn plan_batch(
    client: &GitLabClient,
    components: &[DeployComponentConfig],
    branch: &str,
    bump: Bump,
    cancel: &CancellationToken,
) -> Result<BatchTagPlan, RequestError> {
    let results: Vec<(String, Result<Option<TagPlan>, DeployError>)> =
        stream::iter(components.to_vec())
            .map(|c| async move {
                let r = plan_one(client, &c, branch, bump, cancel).await;
                (c.name.clone(), r)
            })
            .buffered(COMPONENT_CONCURRENCY)
            .collect()
            .await;
    let mut plan = BatchTagPlan {
        branch: branch.to_string(),
        bump,
        items: Vec::new(),
        skipped: Vec::new(),
    };
    for ((name, result), c) in results.into_iter().zip(components) {
        match result {
            Ok(Some(p)) => plan.items.push(p),
            Ok(None) => plan.skipped.push(SkippedComponent {
                component: name,
                reason: "Không có commit mới so với tag mới nhất.".into(),
            }),
            Err(DeployError::Request(e)) if e.is_cancelled() => return Err(e),
            Err(DeployError::Request(e)) if e.status() == Some(404) => {
                plan.skipped.push(SkippedComponent {
                    component: name,
                    reason: format!("Không tìm thấy nhánh {branch} hoặc project {}.", c.project),
                })
            }
            Err(e) => plan.skipped.push(SkippedComponent {
                component: name,
                reason: e.to_ui(client, &c.project).message,
            }),
        }
    }
    Ok(plan)
}

/// The next tag for one picked component. A component with nothing new still gets one: its
/// dependencies may have changed, so it has to be deployed again on the same commit.
async fn plan_one(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    branch: &str,
    bump: Bump,
    cancel: &CancellationToken,
) -> Result<Option<TagPlan>, DeployError> {
    Ok(Some(plan_tag(client, c, branch, bump, cancel).await?))
}

/// Create a batch one component at a time; a refused or failed component does not stop the rest.
pub async fn create_batch(client: &GitLabClient, plan: &BatchTagPlan) -> Vec<TagResult> {
    let mut out = Vec::new();
    for item in &plan.items {
        let result = create_planned_tag(client, item).await;
        out.push(TagResult {
            component: item.component.clone(),
            tag_name: item.tag_name.clone(),
            ok: result.is_ok(),
            error: result.err().map(|e| e.to_ui(client, &item.project)),
        });
    }
    out
}

/// Does running this job need the user's OK first? A redeploy (an environment goes back to an
/// older tag) and starting a production job do: dev, uat and the like start on the click, and a
/// retry of a failed job never asks.
pub fn job_needs_confirm(plan: &JobPlan) -> bool {
    plan.redeploy
        || plan.action == JobAction::Play
            && [plan.stage.as_str(), plan.job_name.as_str()]
                .into_iter()
                .any(|n| super::auto::stage_label(n) == Some("prod"))
}

/// Check a job action against GitLab now: the job must belong to the latest pipeline of the
/// component's latest tag and must still allow the action.
pub async fn plan_job(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    job_id: u64,
    action: JobAction,
    cancel: &CancellationToken,
) -> Result<JobPlan, DeployError> {
    let tags = client
        .version_tags(&c.project, &c.tag_prefix, cancel)
        .await?;
    let latest = latest_of(&tags, &c.tag_prefix)
        .ok_or_else(|| DeployError::Refused(format!("{} chưa có tag nào.", c.name)))?;
    let (pipelines, job) = tokio::try_join!(
        client.pipelines_for_ref(&c.project, &latest.tag, cancel),
        client.job(&c.project, job_id, cancel)
    )?;
    let name = string(&job, "name");
    let job_pipeline = job.get("pipeline").map(|p| uint(p, "id"));
    if pipelines
        .first()
        .map(|p| uint(p, "id"))
        .is_none_or(|id| job_pipeline != Some(id))
    {
        return Err(DeployError::Refused(format!(
            "Job {name} không thuộc pipeline mới nhất của {}. Hãy làm mới và thử lại.",
            latest.tag
        )));
    }
    let status = string(&job, "status");
    if job_action(&status) != Some(action) {
        let verb = if action == JobAction::Play {
            "chạy tay"
        } else {
            "chạy lại"
        };
        return Err(DeployError::Refused(format!(
            "Job {name} đang ở trạng thái \"{status}\", không {verb} được. Hãy làm mới."
        )));
    }
    let commit = job.get("commit");
    Ok(JobPlan {
        component: c.name.clone(),
        project: c.project.clone(),
        tag: latest.tag,
        job_id: uint(&job, "id"),
        job_name: name,
        stage: string(&job, "stage"),
        action,
        short_sha: commit.and_then(|c| st(c, "short_id")).map(str::to_string),
        commit_title: commit.and_then(|c| st(c, "title")).map(str::to_string),
        redeploy: false,
    })
}

/// How many tags "Redeploy an older tag" offers.
pub const REDEPLOY_TAGS: usize = 20;

/// The component's version tags, highest version first.
pub async fn version_tag_list(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    cancel: &CancellationToken,
) -> Result<Vec<VersionTag>, RequestError> {
    let tags = client
        .version_tags(&c.project, &c.tag_prefix, cancel)
        .await?;
    let mut out: Vec<(crate::models::Version, VersionTag)> = tags
        .iter()
        .filter_map(|t| {
            let name = st(t, "name")?;
            let version = parse_tag_version(name, &c.tag_prefix)?;
            let at = t
                .get("commit")
                .and_then(|c| st(c, "created_at"))
                .map(str::to_string);
            Some((
                version,
                VersionTag {
                    tag: name.to_string(),
                    sha: t
                        .get("commit")
                        .and_then(|c| st(c, "id"))
                        .unwrap_or_default()
                        .to_string(),
                    branch: st(t, "message").and_then(branch_in_message),
                    at,
                },
            ))
        })
        .collect();
    out.sort_by_key(|x| std::cmp::Reverse(x.0));
    Ok(out
        .into_iter()
        .map(|(_, t)| t)
        .take(REDEPLOY_TAGS)
        .collect())
}

/// Pages of recent jobs read to find what each environment runs (100 jobs a page).
const ENV_JOB_PAGES: usize = 3;

/// What each deploy job of the component last put on its environment (see [`EnvDeploy`]).
pub async fn env_deploys(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    cancel: &CancellationToken,
) -> Result<Vec<EnvDeploy>, RequestError> {
    let jobs = client
        .recent_jobs(&c.project, ENV_JOB_PAGES, cancel)
        .await?;
    Ok(env_deploys_from_jobs(&jobs, &c.tag_prefix))
}

/// From jobs newest first: per job name, the newest success on a version tag with `prefix`, and
/// a newer pending or running one. Names in the order first seen (newest first).
pub fn env_deploys_from_jobs(jobs: &[Value], prefix: &str) -> Vec<EnvDeploy> {
    let mut sorted: Vec<&Value> = jobs
        .iter()
        .filter(|j| j.get("tag").and_then(Value::as_bool).unwrap_or(false))
        .filter(|j| st(j, "ref").is_some_and(|r| parse_tag_version(r, prefix).is_some()))
        .collect();
    sorted.sort_by_key(|j| std::cmp::Reverse(uint(j, "id")));
    let mut out: Vec<EnvDeploy> = Vec::new();
    for job in sorted {
        let name = string(job, "name");
        let status = string(job, "status");
        let git_ref = string(job, "ref");
        let i = match out.iter().position(|e| e.job == name) {
            Some(i) => i,
            None => {
                out.push(EnvDeploy {
                    job: name,
                    stage: string(job, "stage"),
                    tag: None,
                    finished_at: None,
                    url: None,
                    deploying: None,
                });
                out.len() - 1
            }
        };
        let entry = &mut out[i];
        // Newest first: once the last success is known, older runs change nothing.
        if entry.tag.is_some() {
            continue;
        }
        match status.as_str() {
            "success" => {
                entry.tag = Some(git_ref);
                entry.finished_at = st(job, "finished_at").map(str::to_string);
                entry.url = st(job, "web_url").map(str::to_string);
            }
            "running" | "pending" if entry.deploying.is_none() => entry.deploying = Some(git_ref),
            _ => {}
        }
    }
    out
}

/// "Deploy host-v1.2.3 from develop" → "develop": the branch a tag message names.
pub fn branch_in_message(message: &str) -> Option<String> {
    let rest = message
        .lines()
        .next()?
        .trim()
        .rsplit_once(" from ")?
        .1
        .trim();
    (!rest.is_empty() && !rest.contains(char::is_whitespace)).then(|| rest.to_string())
}

/// Branches that hold a tag's commit, the configured deploy branches first (develop, master…),
/// then the rest by name.
pub async fn tag_branches(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    sha: &str,
    preferred: &[String],
    cancel: &CancellationToken,
) -> Result<Vec<String>, RequestError> {
    let mut names = client.commit_branches(&c.project, sha, cancel).await?;
    let rank = |n: &String| preferred.iter().position(|p| p == n).unwrap_or(usize::MAX);
    names.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a.cmp(b)));
    Ok(names)
}

fn check_version_tag(c: &DeployComponentConfig, tag: &str) -> Result<(), DeployError> {
    if parse_tag_version(tag, &c.tag_prefix).is_none() {
        return Err(DeployError::Refused(format!(
            "{tag} không phải tag version của {}.",
            c.name
        )));
    }
    Ok(())
}

/// Stages of `tag`'s latest pipeline, each job carrying what a redeploy can do with it.
/// `None` when the tag has no pipeline.
pub async fn redeploy_stages(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    tag: &str,
    cancel: &CancellationToken,
) -> Result<Option<Vec<DeployStage>>, DeployError> {
    check_version_tag(c, tag)?;
    let pipelines = client.pipelines_for_ref(&c.project, tag, cancel).await?;
    let Some(id) = pipelines.first().map(|p| uint(p, "id")) else {
        return Ok(None);
    };
    let jobs = client.pipeline_jobs(&c.project, id, cancel).await?;
    let mut stages = map_stages(&jobs);
    for job in stages.iter_mut().flat_map(|s| s.jobs.iter_mut()) {
        job.action = redeploy_action(&job.raw_status);
    }
    Ok(Some(stages))
}

/// Check a redeploy against GitLab now: `tag` is a version tag of the component, the job belongs
/// to the tag's latest pipeline and can still be started or run again.
pub async fn plan_redeploy(
    client: &GitLabClient,
    c: &DeployComponentConfig,
    tag: &str,
    job_id: u64,
    cancel: &CancellationToken,
) -> Result<JobPlan, DeployError> {
    check_version_tag(c, tag)?;
    let (pipelines, job) = tokio::try_join!(
        client.pipelines_for_ref(&c.project, tag, cancel),
        client.job(&c.project, job_id, cancel)
    )?;
    let name = string(&job, "name");
    let job_pipeline = job.get("pipeline").map(|p| uint(p, "id"));
    if pipelines
        .first()
        .map(|p| uint(p, "id"))
        .is_none_or(|id| job_pipeline != Some(id))
    {
        return Err(DeployError::Refused(format!(
            "Job {name} không thuộc pipeline mới nhất của {tag}. Hãy làm mới và thử lại."
        )));
    }
    let status = string(&job, "status");
    let Some(action) = redeploy_action(&status) else {
        return Err(DeployError::Refused(format!(
            "Job {name} đang ở trạng thái \"{status}\", chưa chạy lại được. Đợi nó xong rồi thử lại."
        )));
    };
    let commit = job.get("commit");
    Ok(JobPlan {
        component: c.name.clone(),
        project: c.project.clone(),
        tag: tag.to_string(),
        job_id: uint(&job, "id"),
        job_name: name,
        stage: string(&job, "stage"),
        action,
        short_sha: commit.and_then(|c| st(c, "short_id")).map(str::to_string),
        commit_title: commit.and_then(|c| st(c, "title")).map(str::to_string),
        redeploy: true,
    })
}

pub async fn run_planned_job(client: &GitLabClient, plan: &JobPlan) -> Result<(), RequestError> {
    let action = match plan.action {
        JobAction::Play => "play",
        JobAction::Retry => "retry",
    };
    client.run_job(&plan.project, plan.job_id, action).await?;
    Ok(())
}

/// How many projects `detect_tag_prefixes` reads at once.
pub const DETECT_CONCURRENCY: usize = 6;

/// What a project's tags say about its deploy component.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagGuess {
    pub project: String,
    /// The prefix its version tags use; `""` for bare "1.2.3" tags, `None` when it has none yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub prefix: Option<String>,
    /// Highest-version tag with that prefix.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub latest: Option<String>,
    /// The project could not be read.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    /// Every prefix its version tags use, most used first: a repo with several components
    /// (host-v…, editor-v…) has one entry per component. `prefix` is the first of them.
    pub prefixes: Vec<FoundPrefix>,
}

/// One tag prefix found in a project's tags.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FoundPrefix {
    /// `""` for bare "1.2.3" tags.
    pub prefix: String,
    /// Highest-version tag with that prefix.
    pub latest: String,
    /// How many of the tags read carry it.
    pub count: u32,
}

/// Guess each project's tag prefix from its newest tags, a few projects at a time, in input order.
/// A project that fails keeps its error and does not stop the others.
pub async fn detect_tag_prefixes(
    client: &GitLabClient,
    projects: &[String],
    cancel: &CancellationToken,
) -> Vec<TagGuess> {
    stream::iter(projects.to_vec())
        .map(|project| async move {
            match client.recent_tags(&project, cancel).await {
                Ok(tags) => {
                    let prefixes: Vec<FoundPrefix> = tag_prefixes(tag_names(&tags))
                        .into_iter()
                        .filter_map(|(prefix, count)| {
                            let latest = latest_of(&tags, &prefix)?.tag;
                            Some(FoundPrefix {
                                prefix,
                                latest,
                                count: count as u32,
                            })
                        })
                        .collect();
                    TagGuess {
                        project,
                        prefix: prefixes.first().map(|f| f.prefix.clone()),
                        latest: prefixes.first().map(|f| f.latest.clone()),
                        error: None,
                        prefixes,
                    }
                }
                Err(e) => TagGuess {
                    project,
                    prefix: None,
                    latest: None,
                    error: Some(to_ui_error(&e, "GitLab", client.http().timeout()).message),
                    prefixes: Vec::new(),
                },
            }
        })
        .buffered(DETECT_CONCURRENCY)
        .collect()
        .await
}
