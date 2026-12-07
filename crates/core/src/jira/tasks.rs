//! Load my Jira tasks plus the context for the Epic → US → sub-task view.
//! Translated from `jiraTasks.ts`.

use std::collections::{HashMap, HashSet};

use tokio_util::sync::CancellationToken;

use crate::http::{Log, RequestError};
use crate::models::{IssueLevel, JiraData, TaskItem};
use crate::task_tree::build_task_tree;

use super::mapper::map_issue;
use super::JiraClient;

const KEYS_PER_QUERY: usize = 50;
const MAX_SIBLINGS: usize = 300;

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
            for part in missing.chunks(KEYS_PER_QUERY) {
                let found = search(
                    client,
                    &format!("key in ({})", part.join(",")),
                    part.len(),
                    cancel,
                )
                .await?;
                add(&mut issues, found);
            }
        }
        let mine_set: HashSet<&String> = mine.iter().collect();
        let mut stories: Vec<String> = issues
            .values()
            .filter(|i| i.level == IssueLevel::Standard)
            .filter(|i| {
                mine_set.contains(&i.key)
                    || issues
                        .values()
                        .any(|c| c.parent_key.as_ref() == Some(&i.key) && mine_set.contains(&c.key))
            })
            .map(|i| i.key.clone())
            .collect();
        stories.sort_by(|a, b| crate::task_tree::compare_keys(a, b).then_with(|| a.cmp(b)));
        for part in stories.chunks(KEYS_PER_QUERY) {
            let found = search(
                client,
                &format!("parent in ({}) ORDER BY key ASC", part.join(",")),
                MAX_SIBLINGS,
                cancel,
            )
            .await?;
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
