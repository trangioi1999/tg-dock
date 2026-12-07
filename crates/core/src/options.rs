//! Choices for pickers in Settings: Jira boards and GitLab projects.

use std::collections::BTreeMap;

use futures::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use crate::gitlab::GitLabClient;
use crate::http::RequestError;
use crate::jira::JiraClient;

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
        stream::iter(group_ids.to_vec())
            .map(|g| async move { client.group_projects(&g, cancel).await })
            .buffered(4)
            .collect::<Vec<_>>()
            .await
            .into_iter()
            .collect::<Result<_, _>>()?
    };
    let by_path: BTreeMap<String, ProjectOption> = lists
        .iter()
        .flatten()
        .filter_map(project_option)
        .map(|p| (p.path.clone(), p))
        .collect();
    Ok(by_path.into_values().collect())
}
