//! Merge requests of the current user: three lists (review / assigned / created), approvals,
//! the detail view (files, discussions) and write actions. New in tg-dock (spec §6.4).

use std::collections::HashMap;

use futures::stream::{self, StreamExt};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::mapper::{flag, map_merge_request, map_user, st, string, uint};
use super::GitLabClient;
use crate::http::{to_ui_error, Log, RequestError};
use crate::models::{
    Approvals, DiffStat, MergeRequestItem, MergeRequestLists, MrDetail, MrDiscussion, MrFile,
    MrNote, MrRole, NoteRef, UiError, UiErrorKind,
};

pub const APPROVAL_CONCURRENCY: usize = 8;
/// Notes read per MR of mine, to tell new comments from others apart.
pub const RECENT_NOTES: u32 = 20;
/// Files shown per MR.
pub const MAX_FILES: usize = 200;
/// Diff text shown per file.
pub const MAX_DIFF_BYTES: usize = 300 * 1024;

pub const CONFLICT_MESSAGE: &str = "MR vừa có commit mới, hãy xem lại";

fn rank(role: &MrRole) -> u8 {
    match role {
        MrRole::Author => 0,
        MrRole::Assignee => 1,
        MrRole::Reviewer => 2,
    }
}

/// Merge MR lists by `(project_id, iid)`, recording every role; newest update first.
pub fn merge_lists(lists: &[(&[Value], MrRole)]) -> Vec<MergeRequestItem> {
    let mut order: Vec<(u64, u64)> = Vec::new();
    let mut by_key: HashMap<(u64, u64), (&Value, Vec<MrRole>)> = HashMap::new();
    for (list, role) in lists {
        for raw in *list {
            let key = (uint(raw, "project_id"), uint(raw, "iid"));
            let entry = by_key.entry(key).or_insert_with(|| {
                order.push(key);
                (raw, Vec::new())
            });
            if !entry.1.contains(role) {
                entry.1.push(*role);
            }
        }
    }
    let mut out: Vec<MergeRequestItem> = order
        .iter()
        .map(|key| {
            let (raw, mut roles) = by_key.remove(key).expect("key recorded");
            roles.sort_by_key(rank);
            map_merge_request(raw, roles)
        })
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

/// The tab an MR belongs to: reviewer before assignee before author.
pub fn tab_of(mr: &MergeRequestItem) -> MrRole {
    [MrRole::Reviewer, MrRole::Assignee, MrRole::Author]
        .into_iter()
        .find(|r| mr.roles.contains(r))
        .unwrap_or(MrRole::Author)
}

/// Split into tabs; "review" puts MRs I have not approved first, each tab keeps newest first.
pub fn split_tabs(items: Vec<MergeRequestItem>, me: &str) -> MergeRequestLists {
    let mut lists = MergeRequestLists {
        me: me.to_string(),
        ..Default::default()
    };
    for mr in items {
        match tab_of(&mr) {
            MrRole::Reviewer => lists.review.push(mr),
            MrRole::Assignee => lists.assigned.push(mr),
            MrRole::Author => lists.created.push(mr),
        }
    }
    // Stable sort keeps the updated-desc order inside each group.
    lists.review.sort_by_key(|mr| mr.approved_by_me);
    lists
}

/// `GET …/approvals` → who approved, and the rule counts on GitLab Premium.
pub fn map_approvals(raw: &Value) -> Approvals {
    let approved_by = raw
        .get("approved_by")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|e| e.get("user").filter(|u| u.is_object()))
                .map(map_user)
                .collect()
        })
        .unwrap_or_default();
    let count = |k: &str| raw.get(k).and_then(Value::as_u64).map(|n| n as u32);
    Approvals {
        approved_by,
        required: count("approvals_required"),
        left: count("approvals_left"),
    }
}

fn apply_approvals(mr: &mut MergeRequestItem, approvals: Approvals, me: &str) {
    mr.approved_by_me = approvals.approved_by.iter().any(|u| u.username == me);
    mr.approvals = approvals;
}

/// Comments by someone other than `me`, newest first; system notes ("approved", "added 1
/// commit") are left out.
pub fn comments_by_others(notes: &[Value], me: &str) -> Vec<NoteRef> {
    notes
        .iter()
        .filter(|n| flag(n, "system") != Some(true))
        .filter_map(|n| {
            let author = n.get("author").filter(|a| a.is_object()).map(map_user)?;
            (author.username != me).then(|| NoteRef {
                id: uint(n, "id"),
                author,
            })
        })
        .collect()
}

/// An MR whose comments matter to me: I opened it or it is assigned to me.
fn is_mine(mr: &MergeRequestItem) -> bool {
    mr.roles
        .iter()
        .any(|r| matches!(r, MrRole::Author | MrRole::Assignee))
}

/// Load the three lists, then approvals for each MR (at most 4 at a time; a failure keeps the MR
/// without approval info).
pub async fn load_merge_requests(
    client: &GitLabClient,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<MergeRequestLists, RequestError> {
    // Only the review list needs my username: the other two lists do not wait for it.
    let review_list = async {
        let me = string(&client.current_user(cancel).await?, "username");
        let review = client.open_merge_requests("all", Some(&me), cancel).await?;
        Ok::<_, RequestError>((me, review))
    };
    let ((me, review), assigned, created) = tokio::try_join!(
        review_list,
        client.open_merge_requests("assigned_to_me", None, cancel),
        client.open_merge_requests("created_by_me", None, cancel),
    )?;
    let merged = merge_lists(&[
        (&created, MrRole::Author),
        (&assigned, MrRole::Assignee),
        (&review, MrRole::Reviewer),
    ]);
    let me_ref = me.as_str();
    let items: Vec<MergeRequestItem> = stream::iter(merged)
        .map(|mut mr| async move {
            // Comments are read only where someone else's words matter: my own MRs.
            let notes = async {
                if is_mine(&mr) && mr.user_notes_count > 0 {
                    Some(
                        client
                            .recent_notes(mr.project_id, mr.iid, RECENT_NOTES, cancel)
                            .await,
                    )
                } else {
                    None
                }
            };
            let (approvals, notes) =
                tokio::join!(client.approvals(mr.project_id, mr.iid, cancel), notes);
            let reference = mr.reference.clone();
            let warn = |what: &str, e: &RequestError| {
                if let Some(log) = log {
                    log(&format!("Could not load {what} for {reference}: {e}"));
                }
            };
            match approvals {
                Ok(raw) => apply_approvals(&mut mr, map_approvals(&raw), me_ref),
                Err(e) if e.is_cancelled() => return Err(e),
                Err(e) => warn("approvals", &e),
            }
            match notes {
                Some(Ok(raw)) => mr.recent_comments = comments_by_others(&raw, me_ref),
                Some(Err(e)) if e.is_cancelled() => return Err(e),
                Some(Err(e)) => warn("comments", &e),
                None => {}
            }
            Ok(mr)
        })
        .buffered(APPROVAL_CONCURRENCY)
        .collect::<Vec<Result<_, RequestError>>>()
        .await
        .into_iter()
        .collect::<Result<_, _>>()?;
    Ok(split_tabs(items, &me))
}

/// Roles of `me` on a single MR (detail endpoint).
pub fn roles_of(raw: &Value, me: &str) -> Vec<MrRole> {
    let is_me = |u: &Value| st(u, "username") == Some(me);
    let in_list = |k: &str| {
        raw.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().any(is_me))
    };
    let mut roles = Vec::new();
    if raw.get("author").is_some_and(is_me) {
        roles.push(MrRole::Author);
    }
    if in_list("assignees") || raw.get("assignee").is_some_and(is_me) {
        roles.push(MrRole::Assignee);
    }
    if in_list("reviewers") {
        roles.push(MrRole::Reviewer);
    }
    roles
}

fn count_lines(diff: &str) -> (u32, u32) {
    let mut add = 0;
    let mut del = 0;
    for line in diff.lines() {
        // GitLab's `diff` has no file header, so every +/- line is content.
        if line.starts_with('+') {
            add += 1;
        } else if line.starts_with('-') {
            del += 1;
        }
    }
    (add, del)
}

pub fn map_file(raw: &Value) -> MrFile {
    let diff = string(raw, "diff");
    let (additions, deletions) = count_lines(&diff);
    let too_large = flag(raw, "too_large") == Some(true) || diff.len() > MAX_DIFF_BYTES;
    let collapsed = flag(raw, "collapsed") == Some(true);
    MrFile {
        old_path: string(raw, "old_path"),
        new_path: string(raw, "new_path"),
        new_file: flag(raw, "new_file") == Some(true),
        renamed_file: flag(raw, "renamed_file") == Some(true),
        deleted_file: flag(raw, "deleted_file") == Some(true),
        diff: if too_large || collapsed {
            String::new()
        } else {
            diff
        },
        additions,
        deletions,
        too_large,
        collapsed,
    }
}

pub fn map_discussions(raw: &[Value]) -> Vec<MrDiscussion> {
    raw.iter()
        .filter_map(|d| {
            let notes: Vec<&Value> = d
                .get("notes")?
                .as_array()?
                .iter()
                .filter(|n| flag(n, "system") != Some(true))
                .collect();
            let first = notes.first()?;
            let pos = first.get("position").filter(|p| p.is_object());
            Some(MrDiscussion {
                id: string(d, "id"),
                resolvable: flag(first, "resolvable") == Some(true),
                resolved: flag(first, "resolved") == Some(true),
                path: pos
                    .and_then(|p| st(p, "new_path").or_else(|| st(p, "old_path")))
                    .map(str::to_string),
                line: pos
                    .and_then(|p| {
                        p.get("new_line")
                            .and_then(Value::as_u64)
                            .or_else(|| p.get("old_line").and_then(Value::as_u64))
                    })
                    .map(|l| l as u32),
                notes: notes
                    .iter()
                    .map(|n| MrNote {
                        id: uint(n, "id"),
                        author: n
                            .get("author")
                            .filter(|a| a.is_object())
                            .map(map_user)
                            .unwrap_or_else(|| map_user(&Value::Null)),
                        body: string(n, "body"),
                        created_at: string(n, "created_at"),
                        system: false,
                    })
                    .collect(),
            })
        })
        .collect()
}

async fn files(
    client: &GitLabClient,
    project_id: u64,
    iid: u64,
    cancel: &CancellationToken,
) -> Result<Vec<Value>, RequestError> {
    match client.mr_diffs(project_id, iid, cancel).await {
        // GitLab before 15.7 has no /diffs.
        Err(e) if e.status() == Some(404) => client.mr_changes(project_id, iid, cancel).await,
        other => other,
    }
}

/// Everything the MR detail view shows.
pub async fn load_mr_detail(
    client: &GitLabClient,
    project_id: u64,
    iid: u64,
    me: &str,
    cancel: &CancellationToken,
) -> Result<MrDetail, RequestError> {
    let (raw, approvals, raw_files, raw_discussions) = tokio::try_join!(
        client.merge_request(project_id, iid, cancel),
        client.approvals(project_id, iid, cancel),
        files(client, project_id, iid, cancel),
        client.discussions(project_id, iid, cancel),
    )?;
    let mut mr = map_merge_request(&raw, roles_of(&raw, me));
    apply_approvals(&mut mr, map_approvals(&approvals), me);
    let discussions = map_discussions(&raw_discussions);
    mr.unresolved_threads = discussions
        .iter()
        .filter(|d| d.resolvable && !d.resolved)
        .count() as u32;
    let files_truncated = raw_files.len() > MAX_FILES;
    let files: Vec<MrFile> = raw_files.iter().take(MAX_FILES).map(map_file).collect();
    mr.changes = Some(DiffStat {
        files: raw_files.len() as u32,
        additions: files.iter().map(|f| f.additions).sum(),
        deletions: files.iter().map(|f| f.deletions).sum(),
    });
    Ok(MrDetail {
        mr,
        description: string(&raw, "description"),
        files,
        files_truncated,
        discussions,
    })
}

/// Approve at the sha the user saw; a non-empty comment is posted first.
pub async fn approve(
    client: &GitLabClient,
    project_id: u64,
    iid: u64,
    sha: &str,
    comment: Option<&str>,
) -> Result<(), RequestError> {
    if let Some(body) = comment.map(str::trim).filter(|c| !c.is_empty()) {
        client.comment(project_id, iid, body).await?;
    }
    client.approve(project_id, iid, sha).await?;
    Ok(())
}

/// UI error for a merge: GitLab answers 405 when the MR isn't mergeable yet (draft, pipeline,
/// approvals, open threads), 406 when it has conflicts and 409 when the head moved.
pub fn merge_ui_error(error: &RequestError, client: &GitLabClient) -> UiError {
    let mut ui = mr_ui_error(error, client);
    match error.status() {
        Some(405 | 422) => {
            ui.kind = UiErrorKind::Conflict;
            ui.message = "GitLab won't merge it yet: a required check (approvals, pipeline or threads) isn't met.".to_string();
        }
        Some(406) => {
            ui.kind = UiErrorKind::Conflict;
            ui.message =
                "The branch has conflicts with the target. Resolve them first.".to_string();
        }
        _ => {}
    }
    ui
}

/// UI error for MR write actions: 409 means new commits, 401/403 means no right to approve.
pub fn mr_ui_error(error: &RequestError, client: &GitLabClient) -> UiError {
    let mut ui = to_ui_error(error, "GitLab", client.http().timeout());
    match error.status() {
        Some(409) => {
            ui.kind = UiErrorKind::Conflict;
            ui.message = CONFLICT_MESSAGE.to_string();
        }
        Some(401 | 403) => {
            ui.message = format!("Bạn không có quyền thao tác trên MR này. {}", ui.message);
        }
        _ => {}
    }
    ui
}
