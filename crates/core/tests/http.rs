use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use tg_dock_core::http::*;
use tg_dock_core::models::UiErrorKind;
use tokio_util::sync::CancellationToken;

fn http(t: FakeTransport) -> (Http, Arc<FakeTransport>) {
    let t = Arc::new(t);
    (Http::new(t.clone()), t)
}

fn reply(status: u16) -> FakeTransport {
    FakeTransport::new().route(
        |_, _| true,
        move |_, _| HttpResponse::json(status, &json!({})),
    )
}

fn none() -> CancellationToken {
    CancellationToken::new()
}

#[tokio::test]
async fn returns_parsed_json_and_sends_accept_and_custom_headers() {
    let (h, t) = http(FakeTransport::new().route(|_, _| true, |_, _| json!({"ok": 1})));
    let r = h
        .get_json(
            "https://x.test/api?q=1",
            &[("PRIVATE-TOKEN".into(), "t".into())],
            &none(),
        )
        .await
        .unwrap();
    assert_eq!(r.data, json!({"ok": 1}));
    let call = &t.calls()[0];
    assert_eq!(call.header("accept"), Some("application/json"));
    assert_eq!(call.header("private-token"), Some("t"));
}

#[tokio::test]
async fn logs_method_path_and_status_but_never_headers_or_query() {
    let lines = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = lines.clone();
    let h = Http::new(Arc::new(reply(200)))
        .with_log(Arc::new(move |l: &str| sink.lock().unwrap().push(l.into())));
    h.get_json(
        "https://x.test/api/v4/user?private_token=secret",
        &[("Authorization".into(), "Bearer secret".into())],
        &none(),
    )
    .await
    .unwrap();
    let line = lines.lock().unwrap()[0].clone();
    assert!(
        line.starts_with("GET https://x.test/api/v4/user → 200"),
        "{line}"
    );
    assert!(!line.contains("secret"));
}

#[tokio::test]
async fn maps_status_codes() {
    for (status, kind) in [
        (401, UiErrorKind::Auth),
        (403, UiErrorKind::Forbidden),
        (404, UiErrorKind::NotFound),
        (500, UiErrorKind::Http),
    ] {
        let (h, _) = http(reply(status));
        let e = h
            .get_json("https://x.test", &[], &none())
            .await
            .unwrap_err();
        let e = e.http().unwrap();
        assert_eq!((e.kind, e.status), (kind, Some(status)));
    }
}

#[tokio::test(start_paused = true)]
async fn reads_retry_after_on_429_and_retries_get_once() {
    let (h, t) = http(FakeTransport::new().route(
        |_, _| true,
        |_, _| HttpResponse::json(429, &json!({})).with_header("Retry-After", "30"),
    ));
    let e = h
        .get_json("https://x.test", &[], &none())
        .await
        .unwrap_err();
    let e = e.http().unwrap();
    assert_eq!(
        (e.kind, e.retry_after_seconds),
        (UiErrorKind::RateLimit, Some(30))
    );
    assert_eq!(t.calls().len(), 2);
}

#[tokio::test(start_paused = true)]
async fn retry_succeeds_after_a_502() {
    let n = Arc::new(Mutex::new(0));
    let c = n.clone();
    let (h, t) = http(FakeTransport::new().route(
        |_, _| true,
        move |_, _| {
            let mut n = c.lock().unwrap();
            *n += 1;
            if *n == 1 {
                HttpResponse::json(502, &json!({}))
            } else {
                HttpResponse::json(200, &json!([1]))
            }
        },
    ));
    assert_eq!(
        h.get_json("https://x.test", &[], &none())
            .await
            .unwrap()
            .data,
        json!([1])
    );
    assert_eq!(t.calls().len(), 2);
}

#[tokio::test]
async fn post_is_never_retried() {
    let (h, t) = http(reply(503));
    assert!(h
        .post_json("https://x.test", &[], &json!({}), &none())
        .await
        .is_err());
    assert_eq!(t.calls().len(), 1);
    assert_eq!(
        t.calls()[0].header("content-type"),
        Some("application/json")
    );
}

#[tokio::test]
async fn keeps_the_servers_error_message() {
    let (h, _) = http(FakeTransport::new().route(
        |_, _| true,
        |_, _| {
            HttpResponse::json(
                400,
                &json!({"errorMessages": ["Field 'foo' does not exist."]}),
            )
        },
    ));
    let e = h
        .get_json("https://x.test", &[], &none())
        .await
        .unwrap_err();
    assert_eq!(
        e.http().unwrap().detail.as_deref(),
        Some("Field 'foo' does not exist.")
    );
}

#[tokio::test(start_paused = true)]
async fn times_out() {
    let h = Http::new(Arc::new(
        FakeTransport::new().route(|_, _| true, |_, _| FakeReply::Hang),
    ))
    .with_timeout(Duration::from_millis(20));
    let e = h
        .post_json("https://x.test", &[], &json!({}), &none())
        .await
        .unwrap_err();
    assert_eq!(e.http().unwrap().kind, UiErrorKind::Timeout);
}

#[tokio::test]
async fn reports_cancellation_separately_from_errors() {
    let (h, _) = http(FakeTransport::new().route(|_, _| true, |_, _| FakeReply::Hang));
    let cancel = CancellationToken::new();
    let c = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(10)).await;
        c.cancel();
    });
    assert_eq!(
        h.get_json("https://x.test", &[], &cancel)
            .await
            .unwrap_err(),
        RequestError::Cancelled
    );
}

#[tokio::test]
async fn does_not_start_when_already_cancelled() {
    let (h, t) = http(reply(200));
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(h
        .get_json("https://x.test", &[], &cancel)
        .await
        .unwrap_err()
        .is_cancelled());
    assert!(t.calls().is_empty());
}

#[tokio::test(start_paused = true)]
async fn maps_network_failures() {
    let (h, _) = http(FakeTransport::new().route(
        |_, _| true,
        |_, _| FakeReply::Network("getaddrinfo ENOTFOUND x.test".into()),
    ));
    let e = h
        .get_json("https://x.test", &[], &none())
        .await
        .unwrap_err();
    let e = e.http().unwrap();
    assert_eq!(
        (e.kind, e.message.as_str()),
        (UiErrorKind::Network, "getaddrinfo ENOTFOUND x.test")
    );
}

#[tokio::test]
async fn rejects_invalid_json_and_accepts_empty_bodies() {
    let (h, _) = http(FakeTransport::new().route(
        |_, _| true,
        |_, _| HttpResponse {
            status: 200,
            body: "<html>".into(),
            ..Default::default()
        },
    ));
    assert_eq!(
        h.get_json("https://x.test", &[], &none())
            .await
            .unwrap_err()
            .http()
            .unwrap()
            .kind,
        UiErrorKind::Parse
    );
    let (h, _) = http(FakeTransport::new().route(
        |_, _| true,
        |_, _| HttpResponse {
            status: 204,
            ..Default::default()
        },
    ));
    assert!(h
        .put_json("https://x.test", &[], None, &none())
        .await
        .unwrap()
        .data
        .is_null());
}

#[test]
fn parses_retry_after_seconds_and_http_dates() {
    let now = chrono::DateTime::from_timestamp(10, 0).unwrap();
    assert_eq!(parse_retry_after(Some("12"), now), Some(12));
    assert_eq!(
        parse_retry_after(Some("Thu, 01 Jan 1970 00:00:15 GMT"), now),
        Some(5)
    );
    assert_eq!(parse_retry_after(None, now), None);
    assert_eq!(parse_retry_after(Some("soon"), now), None);
}

#[test]
fn extracts_jira_and_gitlab_error_shapes() {
    assert_eq!(
        extract_error_detail(&json!({"errorMessages": ["a"], "errors": {"jql": "b"}})).as_deref(),
        Some("a b")
    );
    assert_eq!(
        extract_error_detail(&json!({"message": "404 Project Not Found"})).as_deref(),
        Some("404 Project Not Found")
    );
    assert_eq!(
        extract_error_detail(
            &json!({"error": "invalid_token", "error_description": "Token was revoked"})
        )
        .as_deref(),
        Some("Token was revoked invalid_token")
    );
    assert_eq!(extract_error_detail(&json!({})), None);
}

#[test]
fn gives_actionable_messages() {
    let err = |kind, status, retry| {
        RequestError::Http(HttpError {
            kind,
            message: String::new(),
            status,
            retry_after_seconds: retry,
            detail: None,
        })
    };
    let t = Duration::from_secs(15);
    let e = to_ui_error(&err(UiErrorKind::Auth, Some(401), None), "GitLab", t);
    assert_eq!(e.kind, UiErrorKind::Auth);
    assert!(e.message.contains("GitLab từ chối token"));
    assert!(
        to_ui_error(&err(UiErrorKind::RateLimit, Some(429), Some(30)), "Jira", t)
            .message
            .contains("30 giây")
    );
    assert!(
        to_ui_error(&err(UiErrorKind::Timeout, None, None), "Jira", t)
            .message
            .contains("15 giây")
    );
    let mut scope = HttpError::new(UiErrorKind::Forbidden, "");
    scope.detail = Some("insufficient_scope".into());
    assert!(to_ui_error(&RequestError::Http(scope), "GitLab", t)
        .message
        .contains("scope \"api\""));
}

#[test]
fn encodes_components_like_encode_uri_component() {
    assert_eq!(
        encode_component("bb/payment-service"),
        "bb%2Fpayment-service"
    );
    assert_eq!(encode_component("a b!"), "a%20b!");
    assert_eq!(
        build_url(
            "https://x.test/jira",
            "/rest/api/2/search",
            &[("jql", Some("a = b".into())), ("x", None)]
        )
        .unwrap(),
        "https://x.test/jira/rest/api/2/search?jql=a+%3D+b"
    );
}

#[tokio::test]
async fn reqwest_transport_talks_http() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let (mut sock, _) = listener.accept().await.unwrap();
        let mut buf = vec![0u8; 4096];
        let n = sock.read(&mut buf).await.unwrap();
        let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
        assert!(req.contains("user-agent: tg-dock/"));
        let body = r#"{"hello":"world"}"#;
        let resp = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nx-next-page: 2\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        sock.write_all(resp.as_bytes()).await.unwrap();
    });
    let h = Http::new(Arc::new(ReqwestTransport::new()));
    let r = h
        .get_json(&format!("http://{addr}/x"), &[], &none())
        .await
        .unwrap();
    assert_eq!(r.data, json!({"hello": "world"}));
    assert_eq!(r.headers.get("x-next-page").map(String::as_str), Some("2"));
}

#[test]
fn network_hints_point_at_the_cause() {
    assert!(network_hint("invalid peer certificate: UnknownIssuer").contains("CA nội bộ"));
    assert!(network_hint("dns error: failed to lookup address").contains("tên miền"));
    assert_eq!(
        network_hint("connection refused"),
        "Kiểm tra base URL, mạng hoặc VPN."
    );
}
