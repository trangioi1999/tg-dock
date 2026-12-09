//! Choices for pickers in Settings: Jira boards and GitLab projects.

use std::collections::BTreeMap;

use futures::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use crate::cr::source_error;
use crate::gitlab::GitLabClient;
use crate::http::RequestError;
use crate::jira::JiraClient;
use crate::models::SourceCheck;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardOption {
    #[ts(type = "number")]
    pub id: u64,
    pub name: String,
    /// "scrum", "kanban" or "".
    #[serde(rename = "type")]
    #[ts(rename = "type")]
    pub board_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProjectOption {
    pub path: String,
    pub name: String,
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}

pub async fn list_boards(
    client: &JiraClient,
    cancel: &CancellationToken,
) -> Result<Vec<BoardOption>, RequestError> {
    let raw = client.boards(cancel).await?;
    Ok(raw
        .iter()
        .filter_map(|b| {
            Some(BoardOption {
                id: b.get("id")?.as_u64()?,
                name: s(b, "name"),
                board_type: s(b, "type"),
            })
        })
        .collect())
}

fn project_option(raw: &Value) -> Option<ProjectOption> {
    let path = s(raw, "path_with_namespace");
    if path.is_empty() {
        return None;
    }
    let name = Some(s(raw, "name"))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| path.clone());
    Some(ProjectOption { path, name })
}

/// Projects of the given groups (or the ones I am a member of), sorted by path, no duplicates.
pub async fn list_projects(
    client: &GitLabClient,
    group_ids: &[String],
    cancel: &CancellationToken,
) -> Result<Vec<ProjectOption>, RequestError> {
    let lists: Vec<Vec<Value>> = if group_ids.is_empty() {
        vec![client.my_projects(cancel).await?]
    } else {
        // A group GitLab hides (wrong name, not a member) is skipped; only all failing is an error.
        let results = stream::iter(group_ids.to_vec())
            .map(|g| async move { client.group_projects(&g, cancel).await })
            .buffered(4)
            .collect::<Vec<_>>()
            .await;
        let mut lists = Vec::new();
        let mut first_error = None;
        for r in results {
            match r {
                Ok(list) => lists.push(list),
                Err(e) if e.is_cancelled() => return Err(e),
                Err(e) => {
                    first_error.get_or_insert(e);
                }
            }
        }
        if lists.is_empty() {
            if let Some(e) = first_error {
                return Err(e);
            }
        }
        lists
    };
    let by_path: BTreeMap<String, ProjectOption> = lists
        .iter()
        .flatten()
        .filter_map(project_option)
        .map(|p| (p.path.clone(), p))
        .collect();
    Ok(by_path.into_values().collect())
}

/// Can GitLab read each group and project of Settings → GitLab? A group that is private to the
/// user answers 404 like a wrong name; the message says both.
pub async fn check_sources(
    client: &GitLabClient,
    group_ids: &[String],
    project_ids: &[String],
    cancel: &CancellationToken,
) -> Result<Vec<SourceCheck>, RequestError> {
    let timeout = client.http().timeout();
    let items: Vec<(String, bool)> = group_ids
        .iter()
        .map(|g| (g.clone(), true))
        .chain(project_ids.iter().map(|p| (p.clone(), false)))
        .collect();
    let results = stream::iter(items)
        .map(|(id, group)| async move {
            let r = if group {
                client.group(&id, cancel).await
            } else {
                client.project(&id, cancel).await
            };
            (id, group, r)
        })
        .buffered(6)
        .collect::<Vec<_>>()
        .await;
    let mut out = Vec::new();
    for (id, group, r) in results {
        let error = match r {
            Ok(_) => None,
            Err(e) if e.is_cancelled() => return Err(e),
            Err(e) => Some(source_error(&e, &id, group, timeout)),
        };
        out.push(SourceCheck { id, group, error });
    }
    Ok(out)
}
