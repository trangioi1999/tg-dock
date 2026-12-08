//! Load my Jira tasks plus the context for the Epic → US → sub-task view.
//! Translated from `jiraTasks.ts`.

use std::collections::{HashMap, HashSet};

use futures::stream::{self, StreamExt, TryStreamExt};
use tokio_util::sync::CancellationToken;

use crate::http::{Log, RequestError};
use crate::models::{IssueLevel, JiraData, TaskItem};
use crate::task_tree::build_task_tree;

use super::mapper::map_issue;
use super::JiraClient;

const KEYS_PER_QUERY: usize = 50;
const MAX_SIBLINGS: usize = 300;
const QUERY_CONCURRENCY: usize = 4;

async fn search(
    client: &JiraClient,
    jql: &str,
    max: usize,
    cancel: &CancellationToken,
) -> Result<Vec<TaskItem>, RequestError> {
    Ok(client
        .search(jql, max, cancel)
        .await?
        .iter()
        .map(|raw| map_issue(raw, client.base_url()))
        .collect())
}

/// Several searches at once (QUERY_CONCURRENCY at a time); results in query order.
async fn search_all(
    client: &JiraClient,
    queries: Vec<(String, usize)>,
    cancel: &CancellationToken,
) -> Result<Vec<Vec<TaskItem>>, RequestError> {
    stream::iter(queries)
        .map(|(jql, max)| async move { search(client, &jql, max, cancel).await })
        .buffered(QUERY_CONCURRENCY)
        .try_collect()
        .await
}

fn add(issues: &mut HashMap<String, TaskItem>, list: Vec<TaskItem>) {
    for item in list {
        issues.entry(item.key.clone()).or_insert(item);
    }
}

/// Load my issues from the JQL, their missing parents (story, then epic) and all sub-tasks of
/// the stories involved. The last two steps are best effort: on failure my issues are still returned.
pub async fn load_jira_data(
    client: &JiraClient,
    jql: &str,
    max_results: usize,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<JiraData, RequestError> {
    let mut issues: HashMap<String, TaskItem> = HashMap::new();
    let mine_list = search(client, jql, max_results, cancel).await?;
    let mine: Vec<String> = mine_list.iter().map(|i| i.key.clone()).collect();
    add(&mut issues, mine_list);

    let enrich = async {
        for _ in 0..2 {
            let mut missing: Vec<String> = issues
                .values()
                .filter_map(|i| i.parent_key.clone())
                .filter(|k| !issues.contains_key(k))
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            if missing.is_empty() {
                break;
            }
            missing.sort_by(|a, b| crate::task_tree::compare_keys(a, b).then_with(|| a.cmp(b)));
            let queries = missing
                .chunks(KEYS_PER_QUERY)
                .map(|part| (format!("key in ({})", part.join(",")), part.len()))
                .collect();
            for found in search_all(client, queries, cancel).await? {
                add(&mut issues, found);
            }
        }
        let mine_set: HashSet<&String> = mine.iter().collect();
        // Parents of my issues, for "a story I own or one of whose sub-tasks is mine".
        let my_parents: HashSet<&String> = mine
            .iter()
            .filter_map(|k| issues.get(k).and_then(|i| i.parent_key.as_ref()))
            .collect();
        let mut stories: Vec<String> = issues
            .values()
            .filter(|i| i.level == IssueLevel::Standard)
            .filter(|i| mine_set.contains(&i.key) || my_parents.contains(&i.key))
            .map(|i| i.key.clone())
            .collect();
        stories.sort_by(|a, b| crate::task_tree::compare_keys(a, b).then_with(|| a.cmp(b)));
        let queries = stories
            .chunks(KEYS_PER_QUERY)
            .map(|part| {
                (
                    format!("parent in ({}) ORDER BY key ASC", part.join(",")),
                    MAX_SIBLINGS,
                )
            })
            .collect();
        for found in search_all(client, queries, cancel).await? {
            add(&mut issues, found);
        }
        Ok::<(), RequestError>(())
    };
    if let Err(e) = enrich.await {
        if e.is_cancelled() {
            return Err(e);
        }
        if let Some(log) = log {
            log(&format!("Could not load parent/sibling issues: {e}"));
        }
    }
    let tree = build_task_tree(&issues);
    Ok(JiraData { issues, mine, tree })
}
