//! The GitLab section of the board: my open MRs with their head pipeline, recent pipelines per
//! project, and the data used to link Git work to Jira keys. Translated from
//! `GitLabClient.loadDashboard` in task-pilot.

use std::collections::HashSet;

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use futures::stream::{self, StreamExt};
use tokio_util::sync::CancellationToken;

use super::mapper::{
    map_indexed_mr, map_pipeline, map_pipeline_ref, map_push_event, merge_merge_request_lists,
    project_pipelines_url,
};
use super::GitLabClient;
use crate::http::{to_ui_error, Log, RequestError};
use crate::models::{
    GitLabData, IndexedMr, LinkScope, MergeRequestItem, MrRole, ProjectPipelines, PushInfo, UiError,
};

pub const DETAIL_CONCURRENCY: usize = 8;
pub const PIPELINES_PER_PROJECT: usize = 5;
/// How far back the MR index and push history go.
pub const LINK_HISTORY_DAYS: i64 = 60;

#[derive(Debug, Clone, Default)]
pub struct LinkOptions {
    /// Group IDs or paths whose MRs are indexed. Empty = fall back to `project_ids`.
    pub group_ids: Vec<String>,
    pub project_ids: Vec<String>,
    /// For tests; defaults to now.
    pub now: Option<DateTime<Utc>>,
}

/// Nested groups can return the same MR twice; keep the first.
fn unique_mrs(mrs: Vec<IndexedMr>) -> Vec<IndexedMr> {
    let mut seen = HashSet::new();
    mrs.into_iter()
        .filter(|mr| seen.insert((mr.project_id, mr.iid)))
        .collect()
}

pub async fn load_dashboard(
    client: &GitLabClient,
    options: &LinkOptions,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<GitLabData, RequestError> {
    let (assigned, created) = tokio::try_join!(
        client.open_merge_requests("assigned_to_me", None, cancel),
        client.open_merge_requests("created_by_me", None, cancel),
    )?;
    let merged =
        merge_merge_request_lists(&[(&created, MrRole::Author), (&assigned, MrRole::Assignee)]);

    let (merge_requests, projects, links) = tokio::try_join!(
        with_head_pipelines(client, merged, cancel, log),
        all_project_pipelines(client, &options.project_ids, cancel),
        load_links(client, options, cancel),
    )?;
    Ok(GitLabData {
        merge_requests,
        projects,
        mr_index: links.mr_index,
        pushes: links.pushes,
        link_scope: links.link_scope,
        link_error: links.link_error,
    })
}

// The MR list endpoint has no pipeline info; the single-MR endpoint has head_pipeline.
async fn with_head_pipelines(
    client: &GitLabClient,
    mrs: Vec<MergeRequestItem>,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<Vec<MergeRequestItem>, RequestError> {
    stream::iter(mrs)
        .map(|mut mr| async move {
            match client.merge_request(mr.project_id, mr.iid, cancel).await {
                Ok(detail) => {
                    if let Some(p) = detail.get("head_pipeline").filter(|p| p.is_object()) {
                        mr.pipeline = Some(map_pipeline_ref(p));
                    }
                    Ok(mr)
                }
                Err(e) if e.is_cancelled() => Err(e),
                Err(e) => {
                    // Missing pipeline info is not worth failing the whole section.
                    if let Some(log) = log {
                        log(&format!(
                            "Could not load pipeline for {}: {e}",
                            mr.reference
                        ));
                    }
                    Ok(mr)
                }
            }
        })
        .buffered(DETAIL_CONCURRENCY)
        .collect::<Vec<_>>()
        .await
        .into_iter()
        .collect()
}

async fn all_project_pipelines(
    client: &GitLabClient,
    projects: &[String],
    cancel: &CancellationToken,
) -> Result<Vec<ProjectPipelines>, RequestError> {
    stream::iter(projects.to_vec())
        .map(|project| async move { project_pipelines(client, &project, cancel).await })
        .buffered(DETAIL_CONCURRENCY)
        .collect::<Vec<_>>()
        .await
        .into_iter()
        .collect()
}

async fn project_pipelines(
    client: &GitLabClient,
    project: &str,
    cancel: &CancellationToken,
) -> Result<ProjectPipelines, RequestError> {
    match client
        .pipelines(project, PIPELINES_PER_PROJECT, cancel)
        .await
    {
        Ok(raw) => {
            let pipelines: Vec<_> = raw.iter().map(map_pipeline).collect();
            let url = project_pipelines_url(client.base_url(), project, &pipelines);
            Ok(ProjectPipelines {
                project: project.to_string(),
                url,
                pipelines,
                error: None,
            })
        }
        Err(e) if e.is_cancelled() => Err(e),
        Err(e) => Ok(ProjectPipelines {
            project: project.to_string(),
            url: project_pipelines_url(client.base_url(), project, &[]),
            pipelines: Vec::new(),
            error: Some(to_ui_error(
                &e,
                &format!("GitLab ({project})"),
                client.http().timeout(),
            )),
        }),
    }
}

struct Links {
    mr_index: Vec<IndexedMr>,
    pushes: Vec<PushInfo>,
    link_scope: LinkScope,
    link_error: Option<UiError>,
}

async fn load_links(
    client: &GitLabClient,
    options: &LinkOptions,
    cancel: &CancellationToken,
) -> Result<Links, RequestError> {
    let now = options.now.unwrap_or_else(Utc::now);
    let since_at = now - Duration::days(LINK_HISTORY_DAYS);
    let since = since_at.to_rfc3339_opts(SecondsFormat::Millis, true);
    let since_date = since_at.format("%Y-%m-%d").to_string();
    let link_scope = if !options.group_ids.is_empty() {
        LinkScope::Group
    } else if !options.project_ids.is_empty() {
        LinkScope::Projects
    } else {
        LinkScope::None
    };
    let mut link_error: Option<UiError> = None;
    let timeout = client.http().timeout();
    // One failing group does not hide the MRs of the others.
    let sources: Vec<(String, String, bool)> = if !options.group_ids.is_empty() {
        options
            .group_ids
            .iter()
            .map(|g| (format!("group {g}"), g.clone(), true))
            .collect()
    } else {
        options
            .project_ids
            .iter()
            .map(|p| (format!("MR của {p}"), p.clone(), false))
            .collect()
    };
    let since = since.as_str();
    let lists = async {
        stream::iter(sources)
            .map(|(what, id, is_group)| async move {
                let raw = if is_group {
                    client.group_merge_requests(&id, since, cancel).await
                } else {
                    client.project_merge_requests(&id, since, cancel).await
                };
                (
                    what,
                    raw.map(|r| r.iter().map(map_indexed_mr).collect::<Vec<_>>()),
                )
            })
            .buffered(DETAIL_CONCURRENCY)
            .collect::<Vec<_>>()
            .await
    };
    let pushes = async {
        client
            .push_events(&since_date, cancel)
            .await
            .map(|raw| raw.iter().filter_map(map_push_event).collect::<Vec<_>>())
    };
    let (lists, pushes) = tokio::join!(lists, pushes);

    let mut all = Vec::new();
    for (what, result) in lists {
        all.extend(guard(&what, result, &mut link_error, timeout)?);
    }
    let pushes = guard("lịch sử push", pushes, &mut link_error, timeout)?;
    Ok(Links {
        mr_index: unique_mrs(all),
        pushes,
        link_scope,
        link_error,
    })
}

/// A failure is remembered (last one wins) and replaced by an empty list; cancellation stops all.
fn guard<T>(
    what: &str,
    result: Result<Vec<T>, RequestError>,
    error: &mut Option<UiError>,
    timeout: std::time::Duration,
) -> Result<Vec<T>, RequestError> {
    match result {
        Ok(v) => Ok(v),
        Err(e) if e.is_cancelled() => Err(e),
        Err(e) => {
            *error = Some(to_ui_error(&e, &format!("GitLab ({what})"), timeout));
            Ok(Vec::new())
        }
    }
}
