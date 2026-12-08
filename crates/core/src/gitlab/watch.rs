//! Watch the pipeline of a tag that was just created (spec §6.6): every 20 s for up to 15 minutes,
//! reporting each status change, until it finishes or waits for a manual job.

use std::future::Future;
use std::time::Duration;

use tokio_util::sync::CancellationToken;

use crate::http::RequestError;
use crate::models::{PipelineRef, PipelineStatus, TagWatch};

pub const WATCH_EVERY: Duration = Duration::from_secs(20);
pub const WATCH_FOR: Duration = Duration::from_secs(15 * 60);

/// Statuses after which there is nothing more to wait for.
pub fn is_settled(status: PipelineStatus) -> bool {
    matches!(
        status,
        PipelineStatus::Success
            | PipelineStatus::Failed
            | PipelineStatus::Canceled
            | PipelineStatus::Skipped
            | PipelineStatus::Manual
    )
}

/// Poll `fetch` (the newest pipeline of the tag) and call `on_update` after the first successful
/// poll (even when GitLab has no pipeline yet, so the UI can say it is waiting for one), whenever
/// the status changes, and once at the end (`done` or `timedOut`). Fetch errors are skipped; the
/// next poll tries again.
pub async fn watch_tag_pipeline<F, Fut>(
    base: TagWatch,
    fetch: F,
    cancel: &CancellationToken,
    on_update: impl FnMut(TagWatch),
) where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<Option<PipelineRef>, RequestError>>,
{
    watch_pipeline(base, false, fetch, cancel, on_update).await
}

/// Like [`watch_tag_pipeline`], for a pipeline whose manual job was just started: GitLab may still
/// report it as `manual` for a moment, so that stop doesn't count until the pipeline has moved on.
pub async fn watch_after_job<F, Fut>(
    base: TagWatch,
    fetch: F,
    cancel: &CancellationToken,
    on_update: impl FnMut(TagWatch),
) where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<Option<PipelineRef>, RequestError>>,
{
    watch_pipeline(base, true, fetch, cancel, on_update).await
}

async fn watch_pipeline<F, Fut>(
    base: TagWatch,
    mut skip_manual: bool,
    mut fetch: F,
    cancel: &CancellationToken,
    mut on_update: impl FnMut(TagWatch),
) where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<Option<PipelineRef>, RequestError>>,
{
    let start = tokio::time::Instant::now();
    let mut last: Option<PipelineRef> = None;
    let mut first = true;
    loop {
        if cancel.is_cancelled() {
            return;
        }
        if let Ok(pipeline) = fetch().await {
            let status = pipeline.as_ref().map(|p| p.status);
            if skip_manual && status.is_some_and(|s| s != PipelineStatus::Manual) {
                skip_manual = false;
            }
            let settled = !(skip_manual && status == Some(PipelineStatus::Manual))
                && status.is_some_and(is_settled);
            if first || pipeline != last || settled {
                first = false;
                last = pipeline.clone();
                on_update(TagWatch {
                    pipeline,
                    done: settled,
                    ..base.clone()
                });
            }
            if settled {
                return;
            }
        }
        if start.elapsed() + WATCH_EVERY > WATCH_FOR {
            on_update(TagWatch {
                pipeline: last,
                timed_out: true,
                ..base
            });
            return;
        }
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(WATCH_EVERY) => {}
        }
    }
}
