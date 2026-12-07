//! LinearB review threads on my MRs (spec §6.5): unresolved threads whose first note was
//! written by the configured bot.

use futures::stream::{self, StreamExt};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::mapper::{map_review_threads, merge_merge_request_lists};
use super::GitLabClient;
use crate::http::{to_ui_error, RequestError};
use crate::models::{LinearbData, LinearbMr, MrRole, ReviewThread};

pub const DISCUSSION_CONCURRENCY: usize = 4;

fn bot_name(bot: &str) -> String {
    bot.trim().trim_start_matches('@').to_lowercase()
}

/// Unresolved, resolvable threads started by `bot` (username, case-insensitive, `@` optional).
pub fn bot_threads(discussions: &[Value], bot: &str) -> Vec<ReviewThread> {
    let bot = bot_name(bot);
    map_review_threads(discussions)
        .into_iter()
        .filter(|t| t.author.to_lowercase() == bot)
        .collect()
}

/// My open MRs (created + assigned) with their LinearB threads. A failing MR keeps its error and
/// does not block the others.
pub async fn load_linearb(
    client: &GitLabClient,
    bot: &str,
    cancel: &CancellationToken,
) -> Result<LinearbData, RequestError> {
    let (assigned, created) = tokio::try_join!(
        client.open_merge_requests("assigned_to_me", None, cancel),
        client.open_merge_requests("created_by_me", None, cancel),
    )?;
    let mrs =
        merge_merge_request_lists(&[(&created, MrRole::Author), (&assigned, MrRole::Assignee)]);
    let timeout = client.http().timeout();
    let results: Vec<Result<LinearbMr, RequestError>> = stream::iter(mrs)
        .map(|mut mr| async move {
            match client.discussions(mr.project_id, mr.iid, cancel).await {
                Ok(raw) => {
                    let threads = bot_threads(&raw, bot);
                    mr.linearb_open = threads.len() as u32;
                    Ok(LinearbMr {
                        mr,
                        threads,
                        error: None,
                    })
                }
                Err(e) if e.is_cancelled() => Err(e),
                Err(e) => {
                    let error = Some(to_ui_error(
                        &e,
                        &format!("GitLab ({})", mr.reference),
                        timeout,
                    ));
                    Ok(LinearbMr {
                        mr,
                        threads: Vec::new(),
                        error,
                    })
                }
            }
        })
        .buffered(DISCUSSION_CONCURRENCY)
        .collect()
        .await;
    let mut items = Vec::new();
    for r in results {
        let item = r?;
        if !item.threads.is_empty() || item.error.is_some() {
            items.push(item);
        }
    }
    Ok(LinearbData {
        items,
        bot: bot_name(bot),
    })
}
