//! GitHub REST client (github.com or GitHub Enterprise Server), authenticated with a personal
//! access token.

use serde_json::Value;
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::http::{build_url, Http, JsonResponse, Method, RequestError};

pub const PAGE_SIZE: usize = 100;

/// The REST API root for a web address: api.github.com for github.com, `<host>/api/v3` for
/// GitHub Enterprise Server.
pub fn api_url(web_url: &str) -> String {
    let web = web_url.trim().trim_end_matches('/');
    match Url::parse(web)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
    {
        Some(host) if host == "github.com" || host == "www.github.com" => {
            "https://api.github.com".to_string()
        }
        Some(_) => format!("{web}/api/v3"),
        None => web.to_string(),
    }
}

#[derive(Clone)]
pub struct GitHubClient {
    http: Http,
    web_url: String,
    api_url: String,
    token: String,
}

fn list(v: Value) -> Vec<Value> {
    match v {
        Value::Array(items) => items,
        _ => Vec::new(),
    }
}

impl GitHubClient {
    pub fn new(http: Http, web_url: &str, token: &str) -> Self {
        let web_url = web_url.trim().trim_end_matches('/').to_string();
        GitHubClient {
            http,
            api_url: api_url(&web_url),
            web_url,
            token: token.trim().to_string(),
        }
    }

    /// The web address (for links and the URL policy).
    pub fn web_url(&self) -> &str {
        &self.web_url
    }

    pub fn http(&self) -> &Http {
        &self.http
    }

    fn headers(&self) -> [(String, String); 3] {
        [
            (
                "Authorization".to_string(),
                format!("Bearer {}", self.token),
            ),
            (
                "Accept".to_string(),
                "application/vnd.github+json".to_string(),
            ),
            ("X-GitHub-Api-Version".to_string(), "2022-11-28".to_string()),
        ]
    }

    fn url(&self, path: &str, params: &[(&str, Option<String>)]) -> Result<String, RequestError> {
        build_url(&self.api_url, path, params)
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

    /// Page after page (`per_page=100`) until a short page or `max_pages`.
    pub async fn get_all(
        &self,
        path: &str,
        params: &[(&str, Option<String>)],
        max_pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let mut items = Vec::new();
        for page in 1..=max_pages.max(1) {
            let mut all = params.to_vec();
            all.push(("per_page", Some(PAGE_SIZE.to_string())));
            all.push(("page", Some(page.to_string())));
            let batch = list(self.get(path, &all, cancel).await?);
            let short = batch.len() < PAGE_SIZE;
            items.extend(batch);
            if short {
                break;
            }
        }
        Ok(items)
    }

    pub async fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, RequestError> {
        let url = self.url(path, &[])?;
        Ok(self
            .http
            .request(
                method,
                &url,
                &self.headers(),
                body,
                &CancellationToken::new(),
            )
            .await?
            .data)
    }

    /// `GET /user`: login, name, avatar.
    pub async fn current_user(&self, cancel: &CancellationToken) -> Result<Value, RequestError> {
        self.get("/user", &[], cancel).await
    }

    /// `GET /search/issues` for pull requests, newest update first (at most 100).
    pub async fn search_pulls(
        &self,
        query: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        let params = [
            ("q", Some(query.to_string())),
            ("sort", Some("updated".to_string())),
            ("order", Some("desc".to_string())),
            ("per_page", Some(PAGE_SIZE.to_string())),
        ];
        let data = self.get("/search/issues", &params, cancel).await?;
        Ok(data.get("items").cloned().map(list).unwrap_or_default())
    }

    /// "owner/repo" of a repository id.
    pub async fn repo_name(
        &self,
        repo_id: u64,
        cancel: &CancellationToken,
    ) -> Result<String, RequestError> {
        let repo = self
            .get(&format!("/repositories/{repo_id}"), &[], cancel)
            .await?;
        Ok(repo
            .get("full_name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string())
    }

    pub async fn pull(
        &self,
        repo: &str,
        number: u64,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        self.get(&format!("/repos/{repo}/pulls/{number}"), &[], cancel)
            .await
    }

    pub async fn reviews(
        &self,
        repo: &str,
        number: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/repos/{repo}/pulls/{number}/reviews"),
            &[],
            3,
            cancel,
        )
        .await
    }

    pub async fn check_runs(
        &self,
        repo: &str,
        sha: &str,
        cancel: &CancellationToken,
    ) -> Result<Value, RequestError> {
        let params = [("per_page", Some(PAGE_SIZE.to_string()))];
        self.get(
            &format!("/repos/{repo}/commits/{sha}/check-runs"),
            &params,
            cancel,
        )
        .await
    }

    pub async fn files(
        &self,
        repo: &str,
        number: u64,
        max_pages: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/repos/{repo}/pulls/{number}/files"),
            &[],
            max_pages,
            cancel,
        )
        .await
    }

    pub async fn commits(
        &self,
        repo: &str,
        number: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/repos/{repo}/pulls/{number}/commits"),
            &[],
            3,
            cancel,
        )
        .await
    }

    pub async fn issue_comments(
        &self,
        repo: &str,
        number: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/repos/{repo}/issues/{number}/comments"),
            &[],
            3,
            cancel,
        )
        .await
    }

    pub async fn review_comments(
        &self,
        repo: &str,
        number: u64,
        cancel: &CancellationToken,
    ) -> Result<Vec<Value>, RequestError> {
        self.get_all(
            &format!("/repos/{repo}/pulls/{number}/comments"),
            &[],
            3,
            cancel,
        )
        .await
    }
}
