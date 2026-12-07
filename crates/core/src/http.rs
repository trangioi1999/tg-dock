//! HTTP client shared by the Jira and GitLab sources. Translated from
//! `task-pilot/src/sources/http.ts`, plus spec §6.1: one retry for GET on 429/502/503/504 or a
//! network error (waiting `Retry-After`, at most 10 s), cancellation by `CancellationToken`.
//!
//! The network sits behind [`Transport`]: [`ReqwestTransport`] in the app, [`FakeTransport`]
//! in tests (the Rust twin of TaskPilot's `fakeFetch`). Logs carry method, origin + path,
//! status and duration — never headers, query strings or bodies.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures::future::BoxFuture;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::models::{UiError, UiErrorKind};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(20);
/// Longest wait before the single GET retry.
pub const MAX_RETRY_WAIT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
    Put,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Method::Get => "GET",
            Method::Post => "POST",
            Method::Put => "PUT",
        }
    }
}

#[derive(Debug, Clone)]
pub struct HttpRequest {
    pub method: Method,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

impl HttpRequest {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

#[derive(Debug, Clone, Default)]
pub struct HttpResponse {
    pub status: u16,
    /// Lower-case names.
    pub headers: HashMap<String, String>,
    pub body: String,
}

impl HttpResponse {
    pub fn json(status: u16, body: &Value) -> Self {
        HttpResponse {
            status,
            headers: HashMap::new(),
            body: body.to_string(),
        }
    }

    pub fn with_header(mut self, name: &str, value: &str) -> Self {
        self.headers
            .insert(name.to_ascii_lowercase(), value.to_string());
        self
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.to_ascii_lowercase())
            .map(String::as_str)
    }
}

/// Why a transport could not produce a response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportError {
    Network(String),
}

/// Sends one request. Timeouts and cancellation are handled by [`Http`], not here.
pub trait Transport: Send + Sync {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>>;
}

/// An HTTP failure (cancellation is separate: [`RequestError::Cancelled`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpError {
    pub kind: UiErrorKind,
    pub message: String,
    pub status: Option<u16>,
    pub retry_after_seconds: Option<u32>,
    /// Error text from the server body, if any (never contains our headers).
    pub detail: Option<String>,
}

impl HttpError {
    pub fn new(kind: UiErrorKind, message: impl Into<String>) -> Self {
        HttpError {
            kind,
            message: message.into(),
            status: None,
            retry_after_seconds: None,
            detail: None,
        }
    }

    pub fn with_status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RequestError {
    /// The caller cancelled (e.g. pressed Refresh again). Not shown to the user.
    Cancelled,
    Http(HttpError),
}

impl RequestError {
    pub fn is_cancelled(&self) -> bool {
        matches!(self, RequestError::Cancelled)
    }

    pub fn http(&self) -> Option<&HttpError> {
        match self {
            RequestError::Http(e) => Some(e),
            RequestError::Cancelled => None,
        }
    }

    pub fn status(&self) -> Option<u16> {
        self.http().and_then(|e| e.status)
    }
}

impl From<HttpError> for RequestError {
    fn from(e: HttpError) -> Self {
        RequestError::Http(e)
    }
}

impl std::fmt::Display for RequestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RequestError::Cancelled => write!(f, "Request cancelled"),
            RequestError::Http(e) => write!(f, "{}", e.message),
        }
    }
}

impl std::error::Error for RequestError {}

pub type Log = Arc<dyn Fn(&str) + Send + Sync>;

/// A JSON response with its headers.
#[derive(Debug, Clone)]
pub struct JsonResponse {
    pub data: Value,
    pub headers: HashMap<String, String>,
}

/// Parse Retry-After, given either as seconds or as an HTTP date (relative to `now`).
pub fn parse_retry_after(value: Option<&str>, now: chrono::DateTime<chrono::Utc>) -> Option<u32> {
    let value = value?.trim();
    if value.is_empty() {
        return None;
    }
    if let Ok(seconds) = value.parse::<f64>() {
        return (seconds.is_finite() && seconds >= 0.0)
            .then(|| seconds.ceil().min(u32::MAX as f64) as u32);
    }
    let date = chrono::DateTime::parse_from_rfc2822(value).ok()?;
    let ms = (date.with_timezone(&chrono::Utc) - now).num_milliseconds();
    Some(((ms.max(0) as f64) / 1000.0).ceil() as u32)
}

fn strings(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|m| m.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    }
}

fn clip(text: &str) -> String {
    text.chars().take(300).collect()
}

/// Pull a short error message out of a Jira or GitLab error body.
pub fn extract_error_detail(body: &Value) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    match body {
        Value::String(s) => {
            let t = s.trim();
            return (!t.is_empty()).then(|| clip(t));
        }
        Value::Object(b) => {
            if let Some(Value::Array(_)) = b.get("errorMessages") {
                parts.extend(strings(b.get("errorMessages")));
            }
            if let Some(Value::Object(errors)) = b.get("errors") {
                parts.extend(
                    errors
                        .values()
                        .filter_map(|m| m.as_str().map(str::to_string)),
                );
            }
            for key in ["message", "error_description", "error"] {
                parts.extend(strings(b.get(key)));
            }
        }
        _ => return None,
    }
    let text = parts.join(" ");
    let text = text.trim();
    (!text.is_empty()).then(|| clip(text))
}

fn kind_for_status(status: u16) -> UiErrorKind {
    match status {
        401 => UiErrorKind::Auth,
        403 => UiErrorKind::Forbidden,
        404 => UiErrorKind::NotFound,
        429 => UiErrorKind::RateLimit,
        _ => UiErrorKind::Http,
    }
}

/// `origin + path`, without the query (it may hold a token).
pub fn describe_url(url: &str) -> String {
    match Url::parse(url) {
        Ok(u) => format!("{}{}", u.origin().ascii_serialization(), u.path()),
        Err(_) => "(invalid url)".into(),
    }
}

fn retryable(error: &HttpError) -> bool {
    matches!(error.kind, UiErrorKind::Network)
        || matches!(error.status, Some(429 | 502 | 503 | 504))
}

/// The shared client: transport, timeout, log.
#[derive(Clone)]
pub struct Http {
    transport: Arc<dyn Transport>,
    timeout: Duration,
    log: Option<Log>,
}

impl Http {
    pub fn new(transport: Arc<dyn Transport>) -> Self {
        Http {
            transport,
            timeout: DEFAULT_TIMEOUT,
            log: None,
        }
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn with_log(mut self, log: Log) -> Self {
        self.log = Some(log);
        self
    }

    pub fn timeout(&self) -> Duration {
        self.timeout
    }

    fn log(&self, line: &str) {
        if let Some(log) = &self.log {
            log(line);
        }
    }

    pub async fn get_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        self.request(Method::Get, url, headers, None, cancel).await
    }

    pub async fn post_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        body: &Value,
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        self.request(Method::Post, url, headers, Some(body), cancel)
            .await
    }

    pub async fn put_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        body: Option<&Value>,
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        self.request(Method::Put, url, headers, body, cancel).await
    }

    /// One request; GET is retried once on 429/502/503/504 or a network error.
    pub async fn request(
        &self,
        method: Method,
        url: &str,
        headers: &[(String, String)],
        body: Option<&Value>,
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        match self.attempt(method, url, headers, body, cancel).await {
            Err(RequestError::Http(e)) if method == Method::Get && retryable(&e) => {
                let wait = e
                    .retry_after_seconds
                    .map(|s| Duration::from_secs(s as u64))
                    .unwrap_or(Duration::from_secs(1))
                    .min(MAX_RETRY_WAIT);
                tokio::select! {
                    _ = cancel.cancelled() => return Err(RequestError::Cancelled),
                    _ = tokio::time::sleep(wait) => {}
                }
                self.attempt(method, url, headers, body, cancel).await
            }
            other => other,
        }
    }

    async fn attempt(
        &self,
        method: Method,
        url: &str,
        headers: &[(String, String)],
        body: Option<&Value>,
        cancel: &CancellationToken,
    ) -> Result<JsonResponse, RequestError> {
        if cancel.is_cancelled() {
            return Err(RequestError::Cancelled);
        }
        let mut all = vec![("Accept".to_string(), "application/json".to_string())];
        if body.is_some() {
            all.push(("Content-Type".into(), "application/json".into()));
        }
        all.extend(headers.iter().cloned());
        let request = HttpRequest {
            method,
            url: url.to_string(),
            headers: all,
            body: body.map(Value::to_string),
        };
        let target = describe_url(url);
        let started = Instant::now();
        let response = tokio::select! {
            _ = cancel.cancelled() => return Err(RequestError::Cancelled),
            r = tokio::time::timeout(self.timeout, self.transport.send(request)) => r,
        };
        let response = match response {
            Err(_) => {
                self.log(&format!(
                    "{} {target} → timeout after {} ms",
                    method.as_str(),
                    self.timeout.as_millis()
                ));
                return Err(HttpError::new(
                    UiErrorKind::Timeout,
                    format!("Request timed out after {} ms", self.timeout.as_millis()),
                )
                .into());
            }
            Ok(Err(TransportError::Network(reason))) => {
                self.log(&format!(
                    "{} {target} → network error: {reason}",
                    method.as_str()
                ));
                return Err(HttpError::new(UiErrorKind::Network, reason).into());
            }
            Ok(Ok(r)) => r,
        };
        self.log(&format!(
            "{} {target} → {} ({} ms)",
            method.as_str(),
            response.status,
            started.elapsed().as_millis()
        ));

        if !(200..300).contains(&response.status) {
            let parsed: Value = serde_json::from_str(&response.body)
                .unwrap_or_else(|_| Value::String(response.body.clone()));
            let kind = kind_for_status(response.status);
            let retry_after = if kind == UiErrorKind::RateLimit {
                parse_retry_after(response.header("retry-after"), chrono::Utc::now())
            } else {
                None
            };
            return Err(HttpError {
                kind,
                message: format!("HTTP {}", response.status),
                status: Some(response.status),
                retry_after_seconds: retry_after,
                detail: extract_error_detail(&parsed),
            }
            .into());
        }
        // 204 No Content and friends have no body to parse.
        if response.body.trim().is_empty() {
            return Ok(JsonResponse {
                data: Value::Null,
                headers: response.headers,
            });
        }
        match serde_json::from_str(&response.body) {
            Ok(data) => Ok(JsonResponse {
                data,
                headers: response.headers,
            }),
            Err(_) => Err(
                HttpError::new(UiErrorKind::Parse, "Response is not valid JSON")
                    .with_status(response.status)
                    .into(),
            ),
        }
    }
}

/// Decode JSON into a type, turning a mismatch into a `parse` error.
pub fn decode<T: DeserializeOwned>(value: Value) -> Result<T, RequestError> {
    serde_json::from_value(value).map_err(|e| {
        RequestError::Http(HttpError::new(
            UiErrorKind::Parse,
            format!("Unexpected response shape: {e}"),
        ))
    })
}

/// Turn any failure into a short Vietnamese message for the UI.
/// What to check after a connection error, from the low-level message.
pub fn network_hint(message: &str) -> &'static str {
    let m = message.to_lowercase();
    if m.contains("certificate")
        || m.contains("unknownissuer")
        || m.contains("cert") && m.contains("verify")
    {
        "Chứng chỉ HTTPS của server không được tin cậy: thường do CA nội bộ của công ty chưa được cài vào máy (Keychain / Certificate Manager) hoặc mạng có proxy kiểm tra TLS. Mở base URL bằng trình duyệt để xem chứng chỉ, hoặc hỏi IT."
    } else if m.contains("dns") || m.contains("resolve") || m.contains("no such host") {
        "Không phân giải được tên miền: kiểm tra base URL hoặc VPN."
    } else {
        "Kiểm tra base URL, mạng hoặc VPN."
    }
}

pub fn to_ui_error(error: &RequestError, service: &str, timeout: Duration) -> UiError {
    let e = match error {
        RequestError::Cancelled => {
            return UiError {
                kind: UiErrorKind::Http,
                message: format!("Đã hủy tải dữ liệu {service}."),
                status: None,
                retry_after_seconds: None,
            }
        }
        RequestError::Http(e) => e,
    };
    let detail = e
        .detail
        .as_ref()
        .map(|d| format!(" Chi tiết: {d}"))
        .unwrap_or_default();
    let ui = |kind, status: Option<u16>, message: String| UiError {
        kind,
        message,
        status,
        retry_after_seconds: None,
    };
    match e.kind {
        UiErrorKind::Auth => ui(
            UiErrorKind::Auth,
            Some(401),
            format!("{service} từ chối token (401). Token sai hoặc đã hết hạn."),
        ),
        UiErrorKind::Forbidden => {
            let scope = e
                .detail
                .as_deref()
                .is_some_and(|d| d.to_ascii_lowercase().contains("insufficient_scope"));
            ui(
                UiErrorKind::Forbidden,
                Some(403),
                if scope {
                    format!("{service} từ chối (403): token thiếu scope. Thao tác ghi (tạo tag…) cần token có scope \"api\".")
                } else {
                    format!("{service} từ chối truy cập (403). Token thiếu quyền hoặc tài khoản không được phép.{detail}")
                },
            )
        }
        UiErrorKind::NotFound => ui(
            UiErrorKind::NotFound,
            Some(404),
            format!("{service} không tìm thấy tài nguyên (404). Kiểm tra base URL, project hoặc board trong Cài đặt."),
        ),
        UiErrorKind::RateLimit => UiError {
            kind: UiErrorKind::RateLimit,
            status: Some(429),
            retry_after_seconds: e.retry_after_seconds,
            message: format!(
                "{service} đang giới hạn tần suất gọi API (429).{}",
                match e.retry_after_seconds {
                    Some(s) => format!(" Thử lại sau {s} giây."),
                    None => " Thử lại sau ít phút.".into(),
                }
            ),
        },
        UiErrorKind::Timeout => ui(
            UiErrorKind::Timeout,
            None,
            format!(
                "{service} không phản hồi sau {} giây. Kiểm tra mạng hoặc VPN.",
                (timeout.as_millis() as f64 / 1000.0).round()
            ),
        ),
        UiErrorKind::Network => ui(
            UiErrorKind::Network,
            None,
            format!(
                "Không kết nối được tới {service} ({}). {}",
                e.message,
                network_hint(&e.message)
            ),
        ),
        UiErrorKind::Parse => ui(
            UiErrorKind::Parse,
            e.status,
            format!("Phản hồi từ {service} không đúng định dạng JSON."),
        ),
        UiErrorKind::Http | UiErrorKind::Config | UiErrorKind::Conflict => {
            let status = e.status.map(|s| s.to_string()).unwrap_or_default();
            ui(
                UiErrorKind::Http,
                e.status,
                format!("{service} trả về lỗi {status}.{detail}").replace(" .", "."),
            )
        }
    }
}

/// A plain error (not from HTTP) as a UI error.
pub fn other_ui_error(service: &str, message: &str) -> UiError {
    UiError {
        kind: UiErrorKind::Http,
        message: format!("Lỗi khi tải dữ liệu {service}: {message}"),
        status: None,
        retry_after_seconds: None,
    }
}

/// Percent-encode one path segment (like `encodeURIComponent`).
pub fn encode_component(s: &str) -> String {
    const SET: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'!')
        .remove(b'~')
        .remove(b'*')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')');
    percent_encoding::utf8_percent_encode(s, SET).to_string()
}

/// `base + path` with query parameters (`None` values skipped).
pub fn build_url(
    base: &str,
    path: &str,
    params: &[(&str, Option<String>)],
) -> Result<String, RequestError> {
    let mut url = Url::parse(&format!("{base}{path}")).map_err(|e| {
        RequestError::Http(HttpError::new(
            UiErrorKind::Config,
            format!("URL không hợp lệ: {e}"),
        ))
    })?;
    {
        let present: Vec<_> = params
            .iter()
            .filter_map(|(k, v)| v.as_ref().map(|v| (*k, v.as_str())))
            .collect();
        if !present.is_empty() {
            let mut q = url.query_pairs_mut();
            for (k, v) in present {
                q.append_pair(k, v);
            }
        }
    }
    Ok(url.to_string())
}

// ---------------------------------------------------------------------------
// Real transport
// ---------------------------------------------------------------------------

/// reqwest with rustls, gzip and the `tg-dock/<version>` user agent.
pub struct ReqwestTransport {
    client: reqwest::Client,
}

impl ReqwestTransport {
    pub fn new() -> Self {
        let builder = reqwest::Client::builder().user_agent(format!("tg-dock/{}", crate::VERSION));
        // Company Jira/GitLab often use certificates from an internal CA installed in the OS
        // store: trust the OS, not only a bundled root list.
        #[cfg(any(windows, target_os = "macos"))]
        let builder = builder.use_native_tls();
        // Linux: rustls with the bundled roots plus the system roots.
        #[cfg(not(any(windows, target_os = "macos")))]
        let builder = builder.use_rustls_tls();
        let client = builder.build().expect("reqwest client builds");
        ReqwestTransport { client }
    }
}

impl Default for ReqwestTransport {
    fn default() -> Self {
        Self::new()
    }
}

fn error_chain(e: &dyn std::error::Error) -> String {
    let mut message = e.to_string();
    let mut source = e.source();
    while let Some(s) = source {
        message = s.to_string();
        source = s.source();
    }
    message
}

impl Transport for ReqwestTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        Box::pin(async move {
            let method = match request.method {
                Method::Get => reqwest::Method::GET,
                Method::Post => reqwest::Method::POST,
                Method::Put => reqwest::Method::PUT,
            };
            let mut builder = self.client.request(method, &request.url);
            for (k, v) in &request.headers {
                builder = builder.header(k, v);
            }
            if let Some(body) = request.body {
                builder = builder.body(body);
            }
            let response = builder
                .send()
                .await
                .map_err(|e| TransportError::Network(error_chain(&e)))?;
            let status = response.status().as_u16();
            let headers = response
                .headers()
                .iter()
                .filter_map(|(k, v)| {
                    Some((
                        k.as_str().to_ascii_lowercase(),
                        v.to_str().ok()?.to_string(),
                    ))
                })
                .collect();
            let body = response
                .text()
                .await
                .map_err(|e| TransportError::Network(error_chain(&e)))?;
            Ok(HttpResponse {
                status,
                headers,
                body,
            })
        })
    }
}

// ---------------------------------------------------------------------------
// Fake transport (tests)
// ---------------------------------------------------------------------------

type Matcher = Box<dyn Fn(&Url, &HttpRequest) -> bool + Send + Sync>;
type Responder = Box<dyn Fn(&Url, &HttpRequest) -> FakeReply + Send + Sync>;

/// What a fake route answers.
pub enum FakeReply {
    Response(HttpResponse),
    Network(String),
    /// Never answers (for timeout / cancel tests).
    Hang,
}

impl From<Value> for FakeReply {
    fn from(v: Value) -> Self {
        FakeReply::Response(HttpResponse::json(200, &v))
    }
}

impl From<HttpResponse> for FakeReply {
    fn from(r: HttpResponse) -> Self {
        FakeReply::Response(r)
    }
}

/// A transport that answers from a list of routes and records every call. An unmatched
/// request gets `404 {"message":"404 Not Found"}`, like TaskPilot's `fakeFetch`.
#[derive(Default)]
pub struct FakeTransport {
    routes: Vec<(Matcher, Responder)>,
    calls: Mutex<Vec<HttpRequest>>,
}

impl FakeTransport {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a route; the first matching route answers.
    pub fn route<M, R, Out>(mut self, matcher: M, responder: R) -> Self
    where
        M: Fn(&Url, &HttpRequest) -> bool + Send + Sync + 'static,
        R: Fn(&Url, &HttpRequest) -> Out + Send + Sync + 'static,
        Out: Into<FakeReply>,
    {
        self.routes.push((
            Box::new(matcher),
            Box::new(move |u, r| responder(u, r).into()),
        ));
        self
    }

    /// Route on method + exact path.
    pub fn on<R, Out>(self, method: Method, path: &str, responder: R) -> Self
    where
        R: Fn(&Url, &HttpRequest) -> Out + Send + Sync + 'static,
        Out: Into<FakeReply>,
    {
        let path = path.to_string();
        self.route(
            move |u, r| r.method == method && u.path() == path,
            responder,
        )
    }

    pub fn calls(&self) -> Vec<HttpRequest> {
        self.calls.lock().expect("calls lock").clone()
    }

    pub fn call_urls(&self) -> Vec<Url> {
        self.calls()
            .iter()
            .map(|c| Url::parse(&c.url).expect("valid url"))
            .collect()
    }
}

/// A query parameter of a URL.
pub fn query(url: &Url, name: &str) -> Option<String> {
    url.query_pairs()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

impl Transport for FakeTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        self.calls.lock().expect("calls lock").push(request.clone());
        let url = Url::parse(&request.url).expect("fake transport got a valid url");
        let reply = self
            .routes
            .iter()
            .find(|(m, _)| m(&url, &request))
            .map(|(_, r)| r(&url, &request))
            .unwrap_or_else(|| {
                FakeReply::Response(HttpResponse::json(
                    404,
                    &serde_json::json!({"message": "404 Not Found"}),
                ))
            });
        Box::pin(async move {
            match reply {
                FakeReply::Response(r) => Ok(r),
                FakeReply::Network(m) => Err(TransportError::Network(m)),
                FakeReply::Hang => futures::future::pending().await,
            }
        })
    }
}
