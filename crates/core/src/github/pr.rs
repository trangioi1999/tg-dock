//! Pull requests of the current user on GitHub, mapped to the merge request models: the three
//! lists (to review / assigned / created), the detail view and write actions.

use std::collections::HashMap;

use futures::stream::{self, StreamExt};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use super::GitHubClient;
use crate::gitlab::mapper::{flag, st, string, uint};
use crate::gitlab::mr::{split_tabs, CONFLICT_MESSAGE, MAX_DIFF_BYTES, MAX_FILES};
use crate::http::{to_ui_error, Log, Method, RequestError};
use crate::models::{
    Approvals, DiffStat, GitLabSource, MergeRequestItem, MergeRequestLists, MrCommit, MrDetail,
    MrDiscussion, MrFile, MrNote, MrRole, PipelineRef, PipelineStatus, UiError, UiErrorKind,
    UserRef,
};

/// Pull requests read at the same time for their reviews and checks.
pub const DETAIL_CONCURRENCY: usize = 8;

pub fn map_user(raw: &Value) -> UserRef {
    let login = string(raw, "login");
    UserRef {
        name: st(raw, "name")
            .filter(|n| !n.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| login.clone()),
        username: login,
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

/// "owner/repo" of a search result (`repository_url` ends in `/repos/owner/repo`).
pub fn repo_of_search_item(raw: &Value) -> String {
    let url = string(raw, "repository_url");
    match url.rfind("/repos/") {
        Some(i) => url[i + "/repos/".len()..].to_string(),
        None => String::new(),
    }
}

/// The search query for one list: open pull requests, limited to the watched repos.
pub fn list_query(filter: &str, repos: &[String], drafts: bool) -> String {
    let mut q = format!("is:pr is:open archived:false {filter}");
    if !drafts {
        q.push_str(" draft:false");
    }
    for repo in repos {
        q.push_str(&format!(" repo:{repo}"));
    }
    q
}

/// "open" / "closed" + `merged_at` → the GitLab words the UI knows.
fn state_of(raw: &Value) -> String {
    if st(raw, "merged_at").is_some() {
        "merged".to_string()
    } else if st(raw, "state") == Some("closed") {
        "closed".to_string()
    } else {
        "opened".to_string()
    }
}

/// `GET /repos/{repo}/pulls/{n}` → a merge request item (without reviews and checks).
pub fn map_pull(raw: &Value, roles: Vec<MrRole>) -> MergeRequestItem {
    let base = raw.get("base").cloned().unwrap_or(Value::Null);
    let head = raw.get("head").cloned().unwrap_or(Value::Null);
    let repo = base
        .get("repo")
        .and_then(|r| st(r, "full_name"))
        .unwrap_or_default();
    let number = uint(raw, "number");
    let comments = uint(raw, "comments") + uint(raw, "review_comments");
    MergeRequestItem {
        source: GitLabSource::Github,
        id: uint(raw, "id"),
        iid: number,
        project_id: base.get("repo").map(|r| uint(r, "id")).unwrap_or(0),
        reference: format!("{repo}#{number}"),
        title: string(raw, "title"),
        draft: flag(raw, "draft").unwrap_or(false),
        source_branch: string(&head, "ref"),
        target_branch: string(&base, "ref"),
        roles,
        updated_at: string(raw, "updated_at"),
        url: string(raw, "html_url"),
        pipeline: None,
        approved_by_me: false,
        approvals: Approvals::default(),
        reviewers: users(raw, "requested_reviewers"),
        unresolved_threads: 0,
        linearb_open: 0,
        head_sha: string(&head, "sha"),
        changes: raw
            .get("changed_files")
            .and_then(Value::as_u64)
            .map(|files| DiffStat {
                files: files as u32,
                additions: uint(raw, "additions") as u32,
                deletions: uint(raw, "deletions") as u32,
            }),
        author: raw.get("user").filter(|u| u.is_object()).map(map_user),
        user_notes_count: comments as u32,
        recent_comments: Vec::new(),
        state: state_of(raw),
        merged_at: st(raw, "merged_at").map(str::to_string),
        merged_by: raw.get("merged_by").filter(|u| u.is_object()).map(map_user),
        squash: false,
        remove_source_branch: false,
    }
}

/// Check runs of the head commit → one pipeline-like status.
pub fn map_checks(raw: &Value, pr_url: &str) -> Option<PipelineRef> {
    let runs = raw.get("check_runs").and_then(Value::as_array)?;
    if runs.is_empty() {
        return None;
    }
    fn status(r: &Value) -> &str {
        st(r, "status").unwrap_or("")
    }
    fn conclusion(r: &Value) -> &str {
        st(r, "conclusion").unwrap_or("")
    }
    let done = runs.iter().filter(|r| status(r) == "completed").count();
    let any = |f: &dyn Fn(&Value) -> bool| runs.iter().any(f);
    let normalized = if any(&|r| status(r) == "in_progress") {
        PipelineStatus::Running
    } else if any(&|r| matches!(conclusion(r), "failure" | "timed_out" | "startup_failure")) {
        PipelineStatus::Failed
    } else if done < runs.len() {
        PipelineStatus::Pending
    } else if any(&|r| conclusion(r) == "action_required") {
        PipelineStatus::Manual
    } else if any(&|r| conclusion(r) == "cancelled") {
        PipelineStatus::Canceled
    } else if runs.iter().all(|r| conclusion(r) == "skipped") {
        PipelineStatus::Skipped
    } else {
        PipelineStatus::Success
    };
    Some(PipelineRef {
        status: normalized,
        raw_status: format!("{done}/{} checks done", runs.len()),
        url: (!pr_url.is_empty()).then(|| format!("{pr_url}/checks")),
    })
}

/// Reviews → who approved (each person's latest approve or request-changes counts).
pub fn map_reviews(reviews: &[Value], me: &str) -> (Approvals, bool) {
    let mut order: Vec<String> = Vec::new();
    let mut latest: HashMap<String, (&Value, String)> = HashMap::new();
    for r in reviews {
        let state = string(r, "state");
        if !matches!(
            state.as_str(),
            "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED"
        ) {
            continue;
        }
        let Some(user) = r.get("user").filter(|u| u.is_object()) else {
            continue;
        };
        let login = string(user, "login");
        if !latest.contains_key(&login) {
            order.push(login.clone());
        }
        latest.insert(login, (user, state));
    }
    let approved_by: Vec<UserRef> = order
        .iter()
        .filter_map(|login| latest.get(login))
        .filter(|(_, state)| state == "APPROVED")
        .map(|(user, _)| map_user(user))
        .collect();
    let mine = approved_by.iter().any(|u| u.username == me);
    (
        Approvals {
            approved_by,
            required: None,
            left: None,
        },
        mine,
    )
}

fn rank(role: &MrRole) -> u8 {
    match role {
        MrRole::Author => 0,
        MrRole::Assignee => 1,
        MrRole::Reviewer => 2,
    }
}

/// Search results of each list merged by repo and number, with every role.
pub fn merge_found(lists: &[(&[Value], MrRole)]) -> Vec<(String, u64, Vec<MrRole>)> {
    let mut order: Vec<(String, u64)> = Vec::new();
    let mut roles: HashMap<(String, u64), Vec<MrRole>> = HashMap::new();
    for (list, role) in lists {
        for raw in *list {
            let key = (repo_of_search_item(raw), uint(raw, "number"));
            if key.0.is_empty() || key.1 == 0 {
                continue;
            }
            let entry = roles.entry(key.clone()).or_insert_with(|| {
                order.push(key);
                Vec::new()
            });
            if !entry.contains(role) {
                entry.push(*role);
            }
        }
    }
    order
        .into_iter()
        .map(|key| {
            let mut r = roles.remove(&key).unwrap_or_default();
            r.sort_by_key(rank);
            (key.0, key.1, r)
        })
        .collect()
}

/// One pull request with its reviews and checks; a failed review or check read keeps the item.
async fn load_item(
    client: &GitHubClient,
    repo: &str,
    number: u64,
    roles: Vec<MrRole>,
    me: &str,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<MergeRequestItem, RequestError> {
    let raw = client.pull(repo, number, cancel).await?;
    let mut item = map_pull(&raw, roles);
    let warn = |what: &str, e: &RequestError| {
        if let Some(log) = log {
            log(&format!("Could not load {what} for {repo}#{number}: {e}"));
        }
    };
    let sha = item.head_sha.clone();
    let (reviews, checks) = tokio::join!(client.reviews(repo, number, cancel), async {
        if sha.is_empty() {
            Ok(Value::Null)
        } else {
            client.check_runs(repo, &sha, cancel).await
        }
    });
    match reviews {
        Ok(list) => {
            let (approvals, mine) = map_reviews(&list, me);
            item.approvals = approvals;
            item.approved_by_me = mine;
        }
        Err(e) if e.is_cancelled() => return Err(e),
        Err(e) => warn("reviews", &e),
    }
    match checks {
        Ok(raw) => item.pipeline = map_checks(&raw, &item.url),
        Err(e) if e.is_cancelled() => return Err(e),
        Err(e) => warn("checks", &e),
    }
    Ok(item)
}

/// The three lists: pull requests asking for my review (or that I reviewed and are still open),
/// assigned to me, opened by me.
pub async fn load_pull_requests(
    client: &GitHubClient,
    repos: &[String],
    include_drafts: bool,
    cancel: &CancellationToken,
    log: Option<&Log>,
) -> Result<MergeRequestLists, RequestError> {
    let user = client.current_user(cancel).await?;
    let me = string(&user, "login");
    let q_requested = list_query("review-requested:@me", repos, include_drafts);
    let q_reviewed = list_query("reviewed-by:@me -author:@me", repos, include_drafts);
    let q_assigned = list_query("assignee:@me", repos, true);
    let q_created = list_query("author:@me", repos, true);
    let (requested, reviewed, assigned, created) = tokio::try_join!(
        client.search_pulls(&q_requested, cancel),
        client.search_pulls(&q_reviewed, cancel),
        client.search_pulls(&q_assigned, cancel),
        client.search_pulls(&q_created, cancel),
    )?;
    let found = merge_found(&[
        (&created, MrRole::Author),
        (&assigned, MrRole::Assignee),
        (&requested, MrRole::Reviewer),
        (&reviewed, MrRole::Reviewer),
    ]);
    let me_ref = me.as_str();
    let mut items: Vec<MergeRequestItem> = stream::iter(found)
        .map(|(repo, number, roles)| async move {
            load_item(client, &repo, number, roles, me_ref, cancel, log).await
        })
        .buffered(DETAIL_CONCURRENCY)
        .collect::<Vec<Result<_, RequestError>>>()
        .await
        .into_iter()
        .collect::<Result<_, _>>()?;
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    let mut lists = split_tabs(items, &me);
    lists.me_user = Some(map_user(&user)).filter(|u| !u.username.is_empty());
    Ok(lists)
}

/// Roles of `me` on one pull request.
pub fn roles_of(raw: &Value, me: &str) -> Vec<MrRole> {
    let is_me = |u: &Value| st(u, "login") == Some(me);
    let in_list = |k: &str| {
        raw.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().any(is_me))
    };
    let mut roles = Vec::new();
    if raw.get("user").is_some_and(is_me) {
        roles.push(MrRole::Author);
    }
    if in_list("assignees") {
        roles.push(MrRole::Assignee);
    }
    if in_list("requested_reviewers") {
        roles.push(MrRole::Reviewer);
    }
    roles
}

pub fn map_file(raw: &Value) -> MrFile {
    let status = string(raw, "status");
    let patch = st(raw, "patch").map(str::to_string);
    let additions = uint(raw, "additions") as u32;
    let deletions = uint(raw, "deletions") as u32;
    let too_large = patch
        .as_ref()
        .map_or(additions + deletions > 0, |p| p.len() > MAX_DIFF_BYTES);
    let new_path = string(raw, "filename");
    MrFile {
        old_path: st(raw, "previous_filename")
            .map(str::to_string)
            .unwrap_or_else(|| new_path.clone()),
        new_path,
        new_file: status == "added",
        renamed_file: status == "renamed",
        deleted_file: status == "removed",
        diff: if too_large {
            String::new()
        } else {
            patch.unwrap_or_default()
        },
        additions,
        deletions,
        too_large,
        collapsed: false,
    }
}

fn note(raw: &Value) -> MrNote {
    MrNote {
        id: uint(raw, "id"),
        author: raw
            .get("user")
            .filter(|u| u.is_object())
            .map(map_user)
            .unwrap_or(UserRef {
                username: String::new(),
                name: "ghost".to_string(),
                avatar_url: None,
            }),
        body: string(raw, "body"),
        created_at: st(raw, "created_at")
            .or_else(|| st(raw, "submitted_at"))
            .unwrap_or("")
            .to_string(),
        system: false,
    }
}

/// Conversation comments, review summaries and review threads, oldest first. Ids carry a prefix
/// that tells a reply where to go: `i` conversation, `v` review summary, `r` review thread.
pub fn map_discussions(
    issue: &[Value],
    reviews: &[Value],
    review_comments: &[Value],
) -> Vec<MrDiscussion> {
    let mut out: Vec<MrDiscussion> = Vec::new();
    for c in issue {
        out.push(MrDiscussion {
            id: format!("i{}", uint(c, "id")),
            resolvable: false,
            resolved: false,
            path: None,
            line: None,
            notes: vec![note(c)],
        });
    }
    for r in reviews
        .iter()
        .filter(|r| !string(r, "body").trim().is_empty())
    {
        out.push(MrDiscussion {
            id: format!("v{}", uint(r, "id")),
            resolvable: false,
            resolved: false,
            path: None,
            line: None,
            notes: vec![note(r)],
        });
    }
    let mut threads: Vec<(u64, MrDiscussion)> = Vec::new();
    for c in review_comments
        .iter()
        .filter(|c| c.get("in_reply_to_id").and_then(Value::as_u64).is_none())
    {
        let line = c
            .get("line")
            .and_then(Value::as_u64)
            .or_else(|| c.get("original_line").and_then(Value::as_u64));
        threads.push((
            uint(c, "id"),
            MrDiscussion {
                id: format!("r{}", uint(c, "id")),
                resolvable: false,
                resolved: false,
                path: st(c, "path").map(str::to_string),
                line: line.map(|l| l as u32),
                notes: vec![note(c)],
            },
        ));
    }
    for c in review_comments {
        if let Some(parent) = c.get("in_reply_to_id").and_then(Value::as_u64) {
            if let Some((_, d)) = threads.iter_mut().find(|(id, _)| *id == parent) {
                d.notes.push(note(c));
            }
        }
    }
    out.extend(threads.into_iter().map(|(_, d)| d));
    for d in &mut out {
        d.notes.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    }
    out.sort_by(|a, b| {
        let first = |d: &MrDiscussion| {
            d.notes
                .first()
                .map(|n| n.created_at.clone())
                .unwrap_or_default()
        };
        first(a).cmp(&first(b))
    });
    out
}

pub fn map_commit(raw: &Value) -> MrCommit {
    let sha = string(raw, "sha");
    let commit = raw.get("commit").cloned().unwrap_or(Value::Null);
    let author = commit.get("author").cloned().unwrap_or(Value::Null);
    let message = string(&commit, "message");
    MrCommit {
        short_id: sha.chars().take(8).collect(),
        id: sha,
        title: message.lines().next().unwrap_or("").to_string(),
        author_name: string(&author, "name"),
        authored_at: string(&author, "date"),
        url: string(raw, "html_url"),
    }
}

/// The detail view of one pull request.
pub async fn load_pull_detail(
    client: &GitHubClient,
    repo_id: u64,
    number: u64,
    me: &str,
    cancel: &CancellationToken,
) -> Result<MrDetail, RequestError> {
    let repo = client.repo_name(repo_id, cancel).await?;
    let raw = client.pull(&repo, number, cancel).await?;
    let mut mr = map_pull(&raw, roles_of(&raw, me));
    let sha = mr.head_sha.clone();
    let pages = MAX_FILES.div_ceil(super::client::PAGE_SIZE);
    let (files, commits, issue, reviews, review_comments, checks) = tokio::try_join!(
        client.files(&repo, number, pages, cancel),
        client.commits(&repo, number, cancel),
        client.issue_comments(&repo, number, cancel),
        client.reviews(&repo, number, cancel),
        client.review_comments(&repo, number, cancel),
        async {
            if sha.is_empty() {
                Ok(Value::Null)
            } else {
                client.check_runs(&repo, &sha, cancel).await
            }
        },
    )?;
    let (approvals, mine) = map_reviews(&reviews, me);
    mr.approvals = approvals;
    mr.approved_by_me = mine;
    mr.pipeline = map_checks(&checks, &mr.url);
    let total_files = mr.changes.map(|c| c.files as usize).unwrap_or(files.len());
    let mut commits: Vec<MrCommit> = commits.iter().map(map_commit).collect();
    commits.reverse();
    Ok(MrDetail {
        description: string(&raw, "body"),
        files_truncated: total_files > MAX_FILES || files.len() > MAX_FILES,
        files: files.iter().take(MAX_FILES).map(map_file).collect(),
        discussions: map_discussions(&issue, &reviews, &review_comments),
        commits,
        mr,
    })
}

/// Approve the pull request at the commit the user saw.
pub async fn approve(
    client: &GitHubClient,
    repo_id: u64,
    number: u64,
    sha: &str,
    comment: Option<&str>,
) -> Result<(), RequestError> {
    let repo = client.repo_name(repo_id, &CancellationToken::new()).await?;
    let mut body = json!({ "event": "APPROVE", "commit_id": sha });
    if let Some(c) = comment.map(str::trim).filter(|c| !c.is_empty()) {
        body["body"] = json!(c);
    }
    client
        .send(
            Method::Post,
            &format!("/repos/{repo}/pulls/{number}/reviews"),
            Some(&body),
        )
        .await?;
    Ok(())
}

/// A comment on the conversation.
pub async fn comment(
    client: &GitHubClient,
    repo_id: u64,
    number: u64,
    body: &str,
) -> Result<(), RequestError> {
    let repo = client.repo_name(repo_id, &CancellationToken::new()).await?;
    client
        .send(
            Method::Post,
            &format!("/repos/{repo}/issues/{number}/comments"),
            Some(&json!({ "body": body })),
        )
        .await?;
    Ok(())
}

/// A reply: in the review thread for `r…` ids, on the conversation otherwise.
pub async fn reply(
    client: &GitHubClient,
    repo_id: u64,
    number: u64,
    discussion_id: &str,
    body: &str,
) -> Result<(), RequestError> {
    match discussion_id
        .strip_prefix('r')
        .and_then(|id| id.parse::<u64>().ok())
    {
        Some(id) => {
            let repo = client.repo_name(repo_id, &CancellationToken::new()).await?;
            client
                .send(
                    Method::Post,
                    &format!("/repos/{repo}/pulls/{number}/comments/{id}/replies"),
                    Some(&json!({ "body": body })),
                )
                .await?;
            Ok(())
        }
        None => comment(client, repo_id, number, body).await,
    }
}

/// Merge at the commit the user saw: squash or a merge commit.
pub async fn merge(
    client: &GitHubClient,
    repo_id: u64,
    number: u64,
    sha: &str,
    squash: bool,
) -> Result<(), RequestError> {
    let repo = client.repo_name(repo_id, &CancellationToken::new()).await?;
    let body = json!({ "sha": sha, "merge_method": if squash { "squash" } else { "merge" } });
    client
        .send(
            Method::Put,
            &format!("/repos/{repo}/pulls/{number}/merge"),
            Some(&body),
        )
        .await?;
    Ok(())
}

/// A GitHub error worded for the pull request screen.
pub fn pr_ui_error(error: &RequestError, client: &GitHubClient) -> UiError {
    let mut ui = to_ui_error(error, "GitHub", client.http().timeout());
    match error.status() {
        Some(409) => {
            ui.kind = UiErrorKind::Conflict;
            ui.message = CONFLICT_MESSAGE.replace("MR", "Pull request");
        }
        Some(401) => {
            ui.message = format!(
                "GitHub không nhận token. Kiểm tra lại token trong Cài đặt → Git host. {}",
                ui.message
            );
        }
        Some(403 | 404) => {
            ui.message = format!(
                "Token GitHub chưa có quyền với repo này (cần Pull requests, Contents, Checks). {}",
                ui.message
            );
        }
        _ => {}
    }
    ui
}

/// Pull requests per page of the "All" tab.
pub const SEARCH_PAGE: u32 = 20;

/// The search query of the "All" tab: state, who, text (or `#123`), watched repos.
pub fn browse_query(q: &crate::models::MrQuery, repos: &[String]) -> String {
    let mut parts = vec!["is:pr".to_string()];
    match q.state.as_str() {
        "merged" => parts.push("is:merged".into()),
        "opened" => parts.push("is:open".into()),
        "closed" => parts.push("is:closed is:unmerged".into()),
        _ => {}
    }
    match q.who.as_str() {
        "mine" => parts.push("author:@me".into()),
        "reviewed" => parts.push("reviewed-by:@me".into()),
        _ => {
            if repos.is_empty() {
                parts.push("involves:@me".into());
            }
        }
    }
    let search = q.search.trim();
    if let Some(n) = search.strip_prefix('#').and_then(|n| n.parse::<u64>().ok()) {
        parts.push(n.to_string());
    } else if !search.is_empty() {
        parts.push(search.replace('"', ""));
    }
    for repo in repos {
        parts.push(format!("repo:{repo}"));
    }
    parts.join(" ")
}

/// One page of the "All" tab. "Everyone" looks in the watched repos (pull requests I take part
/// in when there are none).
pub async fn search_pull_requests(
    client: &GitHubClient,
    me: &str,
    q: &crate::models::MrQuery,
    repos: &[String],
    cancel: &CancellationToken,
) -> Result<crate::models::MrSearchResult, RequestError> {
    let params = [
        ("q", Some(browse_query(q, repos))),
        ("sort", Some("updated".to_string())),
        ("order", Some("desc".to_string())),
        ("per_page", Some(SEARCH_PAGE.to_string())),
        ("page", Some(q.page.max(1).to_string())),
    ];
    let data = client.get("/search/issues", &params, cancel).await?;
    let found: Vec<Value> = data
        .get("items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let total = uint(&data, "total_count");
    let keys: Vec<(String, u64)> = found
        .iter()
        .map(|raw| (repo_of_search_item(raw), uint(raw, "number")))
        .filter(|(repo, n)| !repo.is_empty() && *n > 0)
        .collect();
    let items: Vec<MergeRequestItem> = stream::iter(keys)
        .map(|(repo, number)| async move {
            let raw = client.pull(&repo, number, cancel).await?;
            Ok::<_, RequestError>(map_pull(&raw, roles_of(&raw, me)))
        })
        .buffered(DETAIL_CONCURRENCY)
        .collect::<Vec<_>>()
        .await
        .into_iter()
        .collect::<Result<_, _>>()?;
    Ok(crate::models::MrSearchResult {
        more: (q.page.max(1) as u64) * (SEARCH_PAGE as u64) < total,
        items,
        skipped: Vec::new(),
    })
}
