//! Map raw GitLab REST responses to models. Translated from `gitlabMapper.ts`; works on
//! `serde_json::Value` so odd fields never fail a whole list.

use std::collections::HashMap;

use serde_json::Value;

use crate::http::encode_component;
use crate::models::{
    Approvals, DeployJob, DeployStage, GitLabSource, IndexedMr, JobAction, MergeRequestItem,
    MrRole, MrState, PipelineItem, PipelineRef, PipelineStatus, PushInfo, ReviewThread, UserRef,
};

pub(crate) fn st<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

pub(crate) fn string(v: &Value, k: &str) -> String {
    st(v, k).unwrap_or("").to_string()
}

pub(crate) fn uint(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(Value::as_u64).unwrap_or(0)
}

pub(crate) fn flag(v: &Value, k: &str) -> Option<bool> {
    v.get(k).and_then(Value::as_bool)
}

fn reference(raw: &Value) -> String {
    raw.get("references")
        .and_then(|r| st(r, "full"))
        .map(str::to_string)
        .unwrap_or_else(|| format!("!{}", uint(raw, "iid")))
}

fn draft(raw: &Value) -> bool {
    flag(raw, "draft")
        .or_else(|| flag(raw, "work_in_progress"))
        .unwrap_or(false)
}

pub fn map_indexed_mr(raw: &Value) -> IndexedMr {
    let state = match st(raw, "state") {
        Some("merged") => MrState::Merged,
        Some("closed") => MrState::Closed,
        Some("locked") => MrState::Locked,
        _ => MrState::Opened,
    };
    IndexedMr {
        iid: uint(raw, "iid"),
        project_id: uint(raw, "project_id"),
        reference: reference(raw),
        title: string(raw, "title"),
        source_branch: string(raw, "source_branch"),
        target_branch: string(raw, "target_branch"),
        state,
        draft: draft(raw),
        has_conflicts: flag(raw, "has_conflicts") == Some(true),
        unresolved_threads: flag(raw, "blocking_discussions_resolved") == Some(false),
        updated_at: string(raw, "updated_at"),
        merged_at: st(raw, "merged_at").map(str::to_string),
        url: string(raw, "web_url"),
    }
}

/// Branch pushes only (tag pushes and branch deletions are skipped).
pub fn map_push_event(raw: &Value) -> Option<PushInfo> {
    let data = raw.get("push_data").filter(|d| d.is_object())?;
    let git_ref = st(data, "ref").filter(|r| !r.is_empty())?;
    if st(data, "ref_type").is_some_and(|t| !t.is_empty() && t != "branch") {
        return None;
    }
    let count = uint(data, "commit_count");
    if count == 0 {
        return None;
    }
    Some(PushInfo {
        project_id: uint(raw, "project_id"),
        branch: git_ref.to_string(),
        commit_title: st(data, "commit_title").map(str::to_string),
        commit_count: count as u32,
        at: string(raw, "created_at"),
    })
}

pub fn map_pipeline_status(raw: Option<&str>) -> PipelineStatus {
    match raw {
        Some("success") => PipelineStatus::Success,
        Some("failed") => PipelineStatus::Failed,
        Some("running") => PipelineStatus::Running,
        Some(
            "created"
            | "waiting_for_resource"
            | "preparing"
            | "pending"
            | "scheduled"
            | "waiting_for_callback",
        ) => PipelineStatus::Pending,
        Some("canceled" | "canceling") => PipelineStatus::Canceled,
        Some("skipped") => PipelineStatus::Skipped,
        Some("manual") => PipelineStatus::Manual,
        _ => PipelineStatus::Unknown,
    }
}

pub fn map_pipeline_ref(raw: &Value) -> PipelineRef {
    PipelineRef {
        status: map_pipeline_status(st(raw, "status")),
        raw_status: string(raw, "status"),
        url: st(raw, "web_url").map(str::to_string),
    }
}

pub fn map_pipeline(raw: &Value) -> PipelineItem {
    let r = map_pipeline_ref(raw);
    PipelineItem {
        source: GitLabSource::Gitlab,
        id: uint(raw, "id"),
        status: r.status,
        raw_status: r.raw_status,
        git_ref: string(raw, "ref"),
        sha: string(raw, "sha"),
        updated_at: st(raw, "updated_at")
            .or_else(|| st(raw, "created_at"))
            .unwrap_or("")
            .to_string(),
        url: string(raw, "web_url"),
    }
}

pub fn map_user(raw: &Value) -> UserRef {
    UserRef {
        username: string(raw, "username"),
        name: st(raw, "name")
            .filter(|n| !n.is_empty())
            .or_else(|| st(raw, "username"))
            .unwrap_or("")
            .to_string(),
        avatar_url: st(raw, "avatar_url")
            .filter(|a| !a.is_empty())
            .map(str::to_string),
    }
}

fn users(raw: &Value, k: &str) -> Vec<UserRef> {
    raw.get(k)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|u| u.is_object()).map(map_user).collect())
        .unwrap_or_default()
}

pub fn map_merge_request(raw: &Value, roles: Vec<MrRole>) -> MergeRequestItem {
    MergeRequestItem {
        source: GitLabSource::Gitlab,
        id: uint(raw, "id"),
        iid: uint(raw, "iid"),
        project_id: uint(raw, "project_id"),
        reference: reference(raw),
        title: string(raw, "title"),
        draft: draft(raw),
        source_branch: string(raw, "source_branch"),
        target_branch: string(raw, "target_branch"),
        roles,
        updated_at: string(raw, "updated_at"),
        url: string(raw, "web_url"),
        pipeline: raw
            .get("head_pipeline")
            .filter(|p| p.is_object())
            .map(map_pipeline_ref),
        approved_by_me: false,
        approvals: Approvals::default(),
        reviewers: users(raw, "reviewers"),
        unresolved_threads: 0,
        linearb_open: 0,
        head_sha: string(raw, "sha"),
        changes: None,
        author: raw.get("author").filter(|a| a.is_object()).map(map_user),
        user_notes_count: uint(raw, "user_notes_count") as u32,
        recent_comments: Vec::new(),
        state: string(raw, "state"),
        merged_at: st(raw, "merged_at").map(str::to_string),
        merged_by: raw.get("merged_by").filter(|a| a.is_object()).map(map_user),
        // `squash_on_merge` (GitLab 16+) also reflects a project that always or never squashes.
        squash: flag(raw, "squash_on_merge")
            .or_else(|| flag(raw, "squash"))
            .unwrap_or(false),
        remove_source_branch: flag(raw, "force_remove_source_branch").unwrap_or(false)
            || flag(raw, "should_remove_source_branch").unwrap_or(false),
    }
}

/// Merge MR lists by id, recording the roles in the order author, assignee, reviewer;
/// newest update first.
pub fn merge_merge_request_lists(lists: &[(&[Value], MrRole)]) -> Vec<MergeRequestItem> {
    let mut order: Vec<u64> = Vec::new();
    let mut by_id: HashMap<u64, (&Value, Vec<MrRole>)> = HashMap::new();
    for (list, role) in lists {
        for raw in *list {
            let id = uint(raw, "id");
            let entry = by_id.entry(id).or_insert_with(|| {
                order.push(id);
                (raw, Vec::new())
            });
            if !entry.1.contains(role) {
                entry.1.push(*role);
            }
        }
    }
    let rank = |r: &MrRole| match r {
        MrRole::Author => 0,
        MrRole::Assignee => 1,
        MrRole::Reviewer => 2,
    };
    let mut out: Vec<MergeRequestItem> = order
        .iter()
        .map(|id| {
            let (raw, mut roles) = by_id.remove(id).expect("id recorded");
            roles.sort_by_key(rank);
            map_merge_request(raw, roles)
        })
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

/// Link to a project's pipeline list. Numeric IDs need a pipeline URL to derive the path.
pub fn project_pipelines_url(
    base_url: &str,
    project: &str,
    pipelines: &[PipelineItem],
) -> Option<String> {
    if project.is_empty() || !project.bytes().all(|b| b.is_ascii_digit()) {
        let path: Vec<String> = project.split('/').map(encode_component).collect();
        return Some(format!("{base_url}/{}/-/pipelines", path.join("/")));
    }
    let sample = pipelines.iter().find(|p| !p.url.is_empty())?.url.clone();
    let (head, id) = sample.rsplit_once('/')?;
    (head.ends_with("/-/pipelines") && !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        .then(|| head.to_string())
}

/// Jobs a person can start: manual ones that are ready, and failed or cancelled ones.
pub fn job_action(raw_status: &str) -> Option<JobAction> {
    match raw_status {
        "manual" => Some(JobAction::Play),
        "failed" | "canceled" => Some(JobAction::Retry),
        _ => None,
    }
}

/// What a redeploy can do with a job of an earlier pipeline: start it if manual, otherwise run it
/// again (GitLab retries finished jobs too, successful ones included).
pub fn redeploy_action(raw_status: &str) -> Option<JobAction> {
    match raw_status {
        "manual" => Some(JobAction::Play),
        "success" | "failed" | "canceled" => Some(JobAction::Retry),
        _ => None,
    }
}

// Most important first: what a stage shows when its jobs differ.
const STAGE_PRIORITY: [PipelineStatus; 8] = [
    PipelineStatus::Running,
    PipelineStatus::Failed,
    PipelineStatus::Pending,
    PipelineStatus::Manual,
    PipelineStatus::Canceled,
    PipelineStatus::Success,
    PipelineStatus::Skipped,
    PipelineStatus::Unknown,
];

fn stage_status(jobs: &[DeployJob]) -> PipelineStatus {
    // An allowed failure does not fail the stage.
    let statuses: Vec<PipelineStatus> = jobs
        .iter()
        .map(|j| {
            if j.status == PipelineStatus::Failed && j.allow_failure {
                PipelineStatus::Success
            } else {
                j.status
            }
        })
        .collect();
    STAGE_PRIORITY
        .into_iter()
        .find(|s| statuses.contains(s))
        .unwrap_or(PipelineStatus::Unknown)
}

/// Group a pipeline's jobs into stages in run order. `jobs` must include retried attempts: the
/// order comes from the first job of each stage, and each job shows its latest attempt.
pub fn map_stages(jobs: &[Value]) -> Vec<DeployStage> {
    let mut sorted: Vec<&Value> = jobs.iter().collect();
    sorted.sort_by_key(|j| uint(j, "id"));
    let mut latest_order: Vec<(String, String)> = Vec::new();
    let mut latest: HashMap<(String, String), &Value> = HashMap::new();
    let mut stage_order: Vec<String> = Vec::new();
    for job in &sorted {
        let key = (string(job, "stage"), string(job, "name"));
        if !latest.contains_key(&key) {
            latest_order.push(key.clone());
        }
        latest.insert(key.clone(), job);
        if !stage_order.contains(&key.0) {
            stage_order.push(key.0);
        }
    }
    let mut stages: Vec<(String, Vec<DeployJob>)> =
        stage_order.into_iter().map(|s| (s, Vec::new())).collect();
    for key in latest_order {
        let job = latest[&key];
        let raw_status = string(job, "status");
        let entry = stages
            .iter_mut()
            .find(|(s, _)| *s == key.0)
            .expect("stage recorded");
        entry.1.push(DeployJob {
            id: uint(job, "id"),
            name: key.1.clone(),
            status: map_pipeline_status(Some(&raw_status)),
            action: job_action(&raw_status),
            raw_status,
            url: st(job, "web_url").map(str::to_string),
            allow_failure: flag(job, "allow_failure") == Some(true),
            started_at: st(job, "started_at").map(str::to_string),
            finished_at: st(job, "finished_at").map(str::to_string),
        });
    }
    stages
        .into_iter()
        .map(|(name, mut jobs)| {
            jobs.sort_by(|a, b| a.name.cmp(&b.name));
            DeployStage {
                name,
                status: stage_status(&jobs),
                jobs,
            }
        })
        .collect()
}

/// Every thread with a first note that is not a system note (resolved ones included).
pub fn map_threads(discussions: &[Value]) -> Vec<(ReviewThread, &Value)> {
    discussions
        .iter()
        .filter_map(|d| {
            let notes = d.get("notes")?.as_array()?;
            let first = notes.first()?;
            if flag(first, "system") == Some(true) {
                return None;
            }
            let pos = first.get("position").filter(|p| p.is_object());
            let path = pos
                .and_then(|p| st(p, "new_path").or_else(|| st(p, "old_path")))
                .map(str::to_string);
            let line = pos
                .and_then(|p| {
                    p.get("new_line")
                        .and_then(Value::as_u64)
                        .or_else(|| p.get("old_line").and_then(Value::as_u64))
                })
                .map(|l| l as u32);
            Some((
                ReviewThread {
                    id: string(d, "id"),
                    author: first
                        .get("author")
                        .and_then(|a| st(a, "username"))
                        .unwrap_or("?")
                        .to_string(),
                    body: string(first, "body"),
                    path,
                    line,
                    created_at: string(first, "created_at"),
                    replies: (notes.len() - 1) as u32,
                    resolved: flag(first, "resolved") == Some(true),
                },
                first,
            ))
        })
        .collect()
}

/// Unresolved, resolvable threads (system notes and plain comments are skipped).
pub fn map_review_threads(discussions: &[Value]) -> Vec<ReviewThread> {
    map_threads(discussions)
        .into_iter()
        .filter(|(t, first)| flag(first, "resolvable") == Some(true) && !t.resolved)
        .map(|(t, _)| t)
        .collect()
}
