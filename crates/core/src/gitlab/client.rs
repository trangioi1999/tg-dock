//! GitLab REST v4 client (gitlab.com or self-hosted), authenticated with a Personal Access
//! Token. Translated from `task-pilot/src/sources/gitlab/gitlabClient.ts` (low-level calls);
//! loaders live in `dashboard`, `mr`, `linearb` and `deploy`.

use futures::stream::{self, StreamExt};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::http::{build_url, encode_component, Http, JsonResponse, Method, RequestError};

pub const PAGE_SIZE: usize = 100;
/// Pages of one list read at the same time once the page count is known.
const PAGE_CONCURRENCY: usize = 4;

/// Project IDs are used as-is; paths like "group/project" are URL-encoded as one segment.
pub fn encode_project(project: &str) -> String {
    encode_component(project.trim())
}

#[derive(Clone)]
pub struct GitLabClient {
    http: Http,
    base_url: String,
    token: String,
}

type Params<'a> = Vec<(&'a str, Option<String>)>;

fn p(k: &str, v: impl ToString) -> (&str, Option<String>) {
    (k, Some(v.to_string()))
}

fn list(v: Value) -> Vec<Value> {
    match v {
        Value::Array(items) => items,
        _ => Vec::new(),
    }
}

impl GitLabClient {
    pub fn new(http: Http, base_url: &str, token: &str) -> Self {
        GitLabClient {
            http,
            base_url: base_url.to_string(),
            token: token.trim().to_string(),
        }
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn http(&self) -> &Http {
        &self.http
    }

    fn headers(&self) -> [(String, String); 1] {
        [("PRIVATE-TOKEN".to_string(), self.token.clone())]
    }

    fn url(&self, path: &str, params: &[(&str, Option<String>)]) -> Result<String, RequestError> {
        build_url(&self.base_url, &format!("/api/v4{path}"), params)
    }

    pub async fn get_raw(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        self.http
            .get_json(&self.url(path, params)?, &self.headers(), cancel)
            .await
    }

    pub async fn get(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        Ok(self.get_raw(path, params, cancel).await?.data)
    }

    /// Like [`Self::get_all`], but once page 1 tells the page count (`x-total-pages`), the
    /// other pages are read together, a few at a time, in order. Without that header (GitLab
    /// leaves it out past 10 000 items) it falls back to one page after another.
    pub async fn get_all_parallel(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        max_pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let page = |n: usize| {
            let mut all: Params = params.to_vec();
            all.push(p("per_page", PAGE_SIZE));
            all.push(p("page", n));
            async move { self.get_raw(path, &all, cancel).await }
        };
        let first = page(1).await?;
        let total = first
            .headers
            .get("x-total-pages")
            .and_then(|t| t.parse::<usize>().ok());
        let next = first.headers.get("x-next-page").cloned();
        let mut items = list(first.data);
        if items.len() < PAGE_SIZE || next.as_deref() == Some("") || max_pages <= 1 {
            return Ok(items);
        }
        let Some(total) = total else {
            // Unknown count: carry on one page at a time.
            for n in 2..=max_pages {
                let r = page(n).await?;
                let next = r.headers.get("x-next-page").cloned();
                let batch = list(r.data);
                let short = batch.len() < PAGE_SIZE;
                items.extend(batch);
                if short || next.as_deref() == Some("") {
                    break;
                }
            }
            return Ok(items);
        };
        let pages: Vec<Result<JsonResponse, RequestError>> = stream::iter(2..=total.min(max_pages))
            .map(page)
            .buffered(PAGE_CONCURRENCY)
            .collect()
            .await;
        for r in pages {
            items.extend(list(r?.data));
        }
        Ok(items)
    }

    /// Follow GitLab page numbers until a short page, no next page, or `max_pages`.
    pub async fn get_all(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        max_pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut items = Vec::new();
        for page in 1..=max_pages {
            let mut all: Params = params.to_vec();
            all.push(p("per_page", PAGE_SIZE));
            all.push(p("page", page));
            let r = self.get_raw(path, &all, cancel).await?;
            let next = r.headers.get("x-next-page").cloned();
            let batch = list(r.data);
            let short = batch.len() < PAGE_SIZE;
            items.extend(batch);
            if short || next.as_deref() == Some("") {
                break;
            }
        }
        Ok(items)
    }

    async fn write(
        &self,
        method: Method,
        path: &str,
        params: &[(&str, Option<String>)],
        body: Option<&Value>,
    ) -> Result<Value, RequestError> {
        let url = self.url(path, params)?;
        let none = CancellationToken::new();
        Ok(self
            .http
            .request(method, &url, &self.headers(), body, &none)
            .await?
            .data)
    }

    // --- dashboard ---

    pub async fn current_user(&self, cancel: &CancellationToken) -> Result<Value, RequestError> {
        self.get("/user", &[], cancel).await
    }

    /// The token's own record (name, scopes, expiry). GitLab ≥ 15.5.
    pub async fn token_self(&self, cancel: &CancellationToken) -> Result<Value, RequestError> {
        self.get("/personal_access_tokens/self", &[], cancel).await
    }

    /// Open MRs for a scope (`assigned_to_me`, `created_by_me`, `all` + reviewer).
    pub async fn open_merge_requests(
        &self,
        scope: &str,
        reviewer: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let params = vec![
            p("scope", scope),
            p("state", "opened"),
            p("per_page", 100),
            ("reviewer_username", reviewer.map(str::to_string)),
        ];
        Ok(list(self.get("/merge_requests", &params, cancel).await?))
    }

    /// One page of MRs for the "All MRs" tab, from `path` (`/merge_requests`, a group's or a
    /// project's), newest update first, and whether there is a next page.
    pub async fn search_merge_requests(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        page: u32,
        per_page: u32,
        cancel: &CancellationToken,
    ) -> Result<(Vec<Value>, bool), RequestError> {
        let mut all: Params = params.to_vec();
        all.push(p("order_by", "updated_at"));
        all.push(p("sort", "desc"));
        all.push(p("per_page", per_page));
        all.push(p("page", page.max(1)));
        let r = self.get_raw(path, &all, cancel).await?;
        let next = r
            .headers
            .get("x-next-page")
            .is_some_and(|n| !n.trim().is_empty());
        let items = list(r.data);
        let more =
            next || (items.len() as u32 >= per_page && !r.headers.contains_key("x-next-page"));
        Ok((items, more))
    }

    pub async fn merge_request(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/projects/{project_id}/merge_requests/{iid}"),
            &[],
            cancel,
        )
        .await
    }

    pub async fn pipelines(
        &self,
        project: &str,
        per_page: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        Ok(list(
            self.get(
                &format!("/projects/{}/pipelines", encode_project(project)),
                &[p("per_page", per_page)],
                cancel,
            )
            .await?,
        ))
    }

    /// Recent MRs (any state) of a group, newest first.
    pub async fn group_merge_requests(
        &self,
        group: &str,
        updated_after: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all_parallel(
            &format!("/groups/{}/merge_requests", encode_project(group)),
            &[
                p("state", "all"),
                p("scope", "all"),
                p("updated_after", updated_after),
                p("order_by", "updated_at"),
                p("sort", "desc"),
            ],
            5,
            cancel,
        )
        .await
    }

    pub async fn project_merge_requests(
        &self,
        project: &str,
        updated_after: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all_parallel(
            &format!("/projects/{}/merge_requests", encode_project(project)),
            &[
                p("state", "all"),
                p("updated_after", updated_after),
                p("order_by", "updated_at"),
                p("sort", "desc"),
            ],
            3,
            cancel,
        )
        .await
    }

    /// One group, without its projects: is it there and can I see it?
    pub async fn group(
        &self,
        group: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/groups/{}", encode_project(group)),
            &[p("with_projects", "false")],
            cancel,
        )
        .await
    }

    /// One project: is it there and can I see it?
    pub async fn project(
        &self,
        project: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/projects/{}", encode_project(project)),
            &[],
            cancel,
        )
        .await
    }

    /// Active projects of a group, including subgroups (up to 300).
    pub async fn group_projects(
        &self,
        group: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/groups/{}/projects", encode_project(group)),
            &[
                p("include_subgroups", "true"),
                p("archived", "false"),
                p("simple", "true"),
                p("order_by", "last_activity_at"),
                p("sort", "desc"),
            ],
            3,
            cancel,
        )
        .await
    }

    /// Projects I am a member of (up to 200).
    pub async fn my_projects(
        &self,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            "/projects",
            &[
                p("membership", "true"),
                p("archived", "false"),
                p("simple", "true"),
                p("order_by", "last_activity_at"),
                p("sort", "desc"),
            ],
            2,
            cancel,
        )
        .await
    }

    /// My push events since `after_date` (YYYY-MM-DD, exclusive).
    pub async fn push_events(
        &self,
        after_date: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            "/events",
            &[
                p("action", "pushed"),
                p("after", after_date),
                p("sort", "desc"),
            ],
            10,
            cancel,
        )
        .await
    }

    // --- merge requests ---

    pub async fn approvals(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/projects/{project_id}/merge_requests/{iid}/approvals"),
            &[],
            cancel,
        )
        .await
    }

    /// The newest notes (comments and system notes) of an MR, one page.
    pub async fn recent_notes(
        &self,
        project_id: u64,
        iid: u64,
        per_page: u32,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let params = vec![
            p("sort", "desc"),
            p("order_by", "created_at"),
            p("per_page", per_page),
        ];
        Ok(list(
            self.get(
                &format!("/projects/{project_id}/merge_requests/{iid}/notes"),
                &params,
                cancel,
            )
            .await?,
        ))
    }

    /// Changed files (GitLab ≥ 15.7: `/diffs`, paginated).
    pub async fn mr_diffs(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let path = format!("/projects/{project_id}/merge_requests/{iid}/diffs");
        let mut items = Vec::new();
        for page in 1..=4 {
            let r = self
                .get_raw(&path, &[p("per_page", 50), p("page", page)], cancel)
                .await?;
            let next = r.headers.get("x-next-page").cloned();
            let batch = list(r.data);
            let short = batch.len() < 50;
            items.extend(batch);
            if short || next.as_deref().unwrap_or("").is_empty() {
                break;
            }
        }
        Ok(items)
    }

    /// Older GitLab: `/changes` returns the MR with a `changes` array.
    pub async fn mr_changes(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let v = self
            .get(
                &format!("/projects/{project_id}/merge_requests/{iid}/changes"),
                &[],
                cancel,
            )
            .await?;
        Ok(v.get("changes").cloned().map(list).unwrap_or_default())
    }

    /// Commits of an MR, newest first (at most 3 pages of 100).
    pub async fn mr_commits(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/projects/{project_id}/merge_requests/{iid}/commits"),
            &[],
            3,
            cancel,
        )
        .await
    }

    pub async fn discussions(
        &self,
        project_id: u64,
        iid: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/projects/{project_id}/merge_requests/{iid}/discussions"),
            &[],
            3,
            cancel,
        )
        .await
    }

    pub async fn discussion(
        &self,
        project_id: u64,
        iid: u64,
        discussion_id: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!(
                "/projects/{project_id}/merge_requests/{iid}/discussions/{}",
                encode_component(discussion_id)
            ),
            &[],
            cancel,
        )
        .await
    }

    pub async fn reply(
        &self,
        project_id: u64,
        iid: u64,
        discussion_id: &str,
        body: &str,
    ) -> Result<Value, RequestError> {
        let path = format!(
            "/projects/{project_id}/merge_requests/{iid}/discussions/{}/notes",
            encode_component(discussion_id)
        );
        self.write(Method::Post, &path, &[], Some(&json!({"body": body})))
            .await
    }

    pub async fn comment(
        &self,
        project_id: u64,
        iid: u64,
        body: &str,
    ) -> Result<Value, RequestError> {
        let path = format!("/projects/{project_id}/merge_requests/{iid}/discussions");
        self.write(Method::Post, &path, &[], Some(&json!({"body": body})))
            .await
    }

    pub async fn resolve(
        &self,
        project_id: u64,
        iid: u64,
        discussion_id: &str,
    ) -> Result<Value, RequestError> {
        let path = format!(
            "/projects/{project_id}/merge_requests/{iid}/discussions/{}",
            encode_component(discussion_id)
        );
        self.write(Method::Put, &path, &[p("resolved", "true")], None)
            .await
    }

    /// Approve the MR at `sha`; GitLab answers 409 when the head moved.
    pub async fn approve(
        &self,
        project_id: u64,
        iid: u64,
        sha: &str,
    ) -> Result<Value, RequestError> {
        let path = format!("/projects/{project_id}/merge_requests/{iid}/approve");
        self.write(Method::Post, &path, &[], Some(&json!({"sha": sha})))
            .await
    }

    pub async fn unapprove(&self, project_id: u64, iid: u64) -> Result<Value, RequestError> {
        let path = format!("/projects/{project_id}/merge_requests/{iid}/unapprove");
        self.write(Method::Post, &path, &[], None).await
    }

    /// Merges now. `sha` must still be the MR head, so GitLab refuses (409) if commits came in
    /// after the user looked at it.
    pub async fn merge(
        &self,
        project_id: u64,
        iid: u64,
        sha: &str,
        squash: bool,
        remove_source_branch: bool,
    ) -> Result<Value, RequestError> {
        let path = format!("/projects/{project_id}/merge_requests/{iid}/merge");
        let body = json!({
            "sha": sha,
            "squash": squash,
            "should_remove_source_branch": remove_source_branch,
        });
        self.write(Method::Put, &path, &[], Some(&body)).await
    }

    // --- deploy ---

    /// Tags starting with `prefix` (GitLab's "^" search anchors at the start), up to 300.
    /// An empty prefix (tags that are just "1.2.3") asks for every tag.
    pub async fn tags(
        &self,
        project: &str,
        prefix: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.tag_pages(project, prefix, 3, cancel).await
    }

    /// Tags with `prefix`, highest version first (GitLab ≥ 15.4 sorts by version), one page:
    /// the latest version is on it, so one request instead of up to three. Older GitLab refuses
    /// `order_by=version` with 400; then this reads like [`Self::tags`].
    pub async fn version_tags(
        &self,
        project: &str,
        prefix: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut params = vec![p("order_by", "version"), p("sort", "desc")];
        if !prefix.is_empty() {
            params.push(p("search", format!("^{prefix}")));
        }
        let path = format!("/projects/{}/repository/tags", encode_project(project));
        match self.get_all(&path, &params, 1, cancel).await {
            Err(e) if e.status() == Some(400) => self.tags(project, prefix, cancel).await,
            other => other,
        }
    }

    /// The newest tags of a project (up to 3 pages), to find its tag prefixes: a repo with
    /// several components needs enough tags to see the ones released less often.
    pub async fn recent_tags(
        &self,
        project: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.tag_pages(project, "", 3, cancel).await
    }

    async fn tag_pages(
        &self,
        project: &str,
        prefix: &str,
        pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut params = vec![p("order_by", "updated"), p("sort", "desc")];
        if !prefix.is_empty() {
            params.push(p("search", format!("^{prefix}")));
        }
        self.get_all(
            &format!("/projects/{}/repository/tags", encode_project(project)),
            &params,
            pages,
            cancel,
        )
        .await
    }

    pub async fn branch(
        &self,
        project: &str,
        name: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!(
                "/projects/{}/repository/branches/{}",
                encode_project(project),
                encode_component(name)
            ),
            &[],
            cancel,
        )
        .await
    }

    /// Branches whose history contains `sha` (GET …/repository/commits/:sha/refs?type=branch).
    pub async fn commit_branches(
        &self,
        project: &str,
        sha: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<String>, RequestError> {
        let raw = self
            .get(
                &format!(
                    "/projects/{}/repository/commits/{}/refs",
                    encode_project(project),
                    encode_component(sha)
                ),
                &[
                    ("type", Some("branch".to_string())),
                    ("per_page", Some("100".to_string())),
                ],
                cancel,
            )
            .await?;
        Ok(list(raw)
            .iter()
            .filter_map(|r| r.get("name").and_then(Value::as_str).map(str::to_string))
            .collect())
    }

    pub async fn pipelines_for_ref(
        &self,
        project: &str,
        git_ref: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        Ok(list(
            self.get(
                &format!("/projects/{}/pipelines", encode_project(project)),
                &[p("ref", git_ref), p("per_page", 1)],
                cancel,
            )
            .await?,
        ))
    }

    /// The project's latest jobs that succeeded or are going on now, newest first.
    pub async fn recent_jobs(
        &self,
        project: &str,
        max_pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/projects/{}/jobs", encode_project(project)),
            &[
                p("scope[]", "success"),
                p("scope[]", "running"),
                p("scope[]", "pending"),
            ],
            max_pages,
            cancel,
        )
        .await
    }

    /// Every job of a pipeline, including retried attempts (needed to order stages).
    pub async fn pipeline_jobs(
        &self,
        project: &str,
        pipeline_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!(
                "/projects/{}/pipelines/{pipeline_id}/jobs",
                encode_project(project)
            ),
            &[p("include_retried", "true")],
            3,
            cancel,
        )
        .await
    }

    pub async fn job(
        &self,
        project: &str,
        job_id: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/projects/{}/jobs/{job_id}", encode_project(project)),
            &[],
            cancel,
        )
        .await
    }

    /// Commits from `from` to `to` (`straight=true`: `from..to`).
    pub async fn compare(
        &self,
        project: &str,
        from: &str,
        to: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(
            &format!("/projects/{}/repository/compare", encode_project(project)),
            &[p("from", from), p("to", to), p("straight", "true")],
            cancel,
        )
        .await
    }

    /// Start a manual job ("play") or run a finished one again ("retry"). Needs the "api" scope.
    pub async fn run_job(
        &self,
        project: &str,
        job_id: u64,
        action: &str,
    ) -> Result<Value, RequestError> {
        self.write(
            Method::Post,
            &format!(
                "/projects/{}/jobs/{job_id}/{action}",
                encode_project(project)
            ),
            &[],
            None,
        )
        .await
    }

    /// Create a tag on an exact commit. Needs the "api" scope.
    pub async fn create_tag(
        &self,
        project: &str,
        tag_name: &str,
        sha: &str,
        message: &str,
    ) -> Result<Value, RequestError> {
        let body = json!({"tag_name": tag_name, "ref": sha, "message": message});
        self.write(
            Method::Post,
            &format!("/projects/{}/repository/tags", encode_project(project)),
            &[],
            Some(&body),
        )
        .await
    }
}
