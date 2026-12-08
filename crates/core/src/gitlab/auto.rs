//! Deploy automation for pipelines TG Dock watches: run a failed job again (up to a set number of
//! times) and start the manual jobs of the stages the user chose (e.g. "uat"). Pure rules here;
//! the app checks each step against GitLab again before running it.

use std::collections::HashMap;

use crate::models::{DeployStage, JobAction, PipelineStatus};

/// Most retries the settings allow per job.
pub const MAX_AUTO_RETRY: u32 = 3;

/// One job to start on the user's behalf.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoStep {
    pub job_id: u64,
    pub job_name: String,
    pub stage: String,
    pub action: JobAction,
    /// For a retry: which attempt this is (1 = first retry).
    pub attempt: u32,
}

/// "deploy dev" / "deploy_uat" / "🚀 production" → "dev" / "uat" / "prod"; `None` for other
/// stages. Same rule as the Deploy tab's stage chips.
pub fn stage_label(name: &str) -> Option<&'static str> {
    name.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_lowercase())
        .find_map(|w| match w {
            "dev" => Some("dev"),
            "uat" => Some("uat"),
            "qa" => Some("qa"),
            "stage" | "staging" => Some("staging"),
            "prod" | "production" => Some("prod"),
            _ => None,
        })
}

/// Does a configured entry ("uat", "deploy-uat") name this stage or job?
fn chosen(stages: &[String], stage: &str, job: &str) -> bool {
    stages.iter().any(|s| {
        let s = s.trim().to_ascii_lowercase();
        !s.is_empty()
            && (stage.to_ascii_lowercase() == s
                || job.to_ascii_lowercase() == s
                || stage_label(stage).is_some_and(|l| l == s))
    })
}

/// What to start now, given the pipeline's stages, the settings and the retries already made in
/// this watch (by job name). Only the first unfinished stage is looked at, like the Run button.
pub fn next_auto_step(
    stages: &[DeployStage],
    retry_limit: u32,
    run_stages: &[String],
    retries: &HashMap<String, u32>,
) -> Option<AutoStep> {
    let stage = stages
        .iter()
        .find(|s| s.status != PipelineStatus::Success && s.status != PipelineStatus::Skipped)?;
    match stage.status {
        PipelineStatus::Failed => {
            let job = stage.jobs.iter().find(|j| {
                j.status == PipelineStatus::Failed
                    && !j.allow_failure
                    && j.action == Some(JobAction::Retry)
            })?;
            let done = retries.get(&job.name).copied().unwrap_or(0);
            (done < retry_limit.min(MAX_AUTO_RETRY)).then(|| AutoStep {
                job_id: job.id,
                job_name: job.name.clone(),
                stage: stage.name.clone(),
                action: JobAction::Retry,
                attempt: done + 1,
            })
        }
        PipelineStatus::Manual => {
            let job = stage.jobs.iter().find(|j| {
                j.action == Some(JobAction::Play) && chosen(run_stages, &stage.name, &j.name)
            })?;
            Some(AutoStep {
                job_id: job.id,
                job_name: job.name.clone(),
                stage: stage.name.clone(),
                action: JobAction::Play,
                attempt: 0,
            })
        }
        _ => None,
    }
}
