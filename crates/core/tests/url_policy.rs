use tg_dock_core::url_policy::is_allowed_external_url;

fn bases() -> Vec<String> {
    vec![
        "https://acme.atlassian.net".into(),
        "http://gitlab.intra:8080".into(),
    ]
}

#[test]
fn allows_urls_on_configured_hosts() {
    let b = bases();
    assert!(is_allowed_external_url(
        "https://acme.atlassian.net/browse/PROJ-1",
        &b
    ));
    assert!(is_allowed_external_url(
        "http://gitlab.intra:8080/g/p/-/merge_requests/1",
        &b
    ));
    assert!(is_allowed_external_url("https://gitlab.intra/g/p", &b));
}

#[test]
fn blocks_other_hosts_schemes_and_http_upgrades() {
    let b = bases();
    assert!(!is_allowed_external_url(
        "https://evil.example/browse/PROJ-1",
        &b
    ));
    assert!(!is_allowed_external_url(
        "https://acme.atlassian.net.evil.example/",
        &b
    ));
    assert!(!is_allowed_external_url(
        "http://acme.atlassian.net/browse/PROJ-1",
        &b
    ));
    assert!(!is_allowed_external_url("javascript:alert(1)", &b));
    assert!(!is_allowed_external_url("file:///etc/passwd", &b));
    assert!(!is_allowed_external_url(
        "https://user:pw@acme.atlassian.net/",
        &b
    ));
    assert!(!is_allowed_external_url("not a url", &b));
    assert!(!is_allowed_external_url("https://acme.atlassian.net/", &[]));
}

#[test]
fn host_match_ignores_case_and_checks_ports() {
    let b = bases();
    assert!(is_allowed_external_url("https://ACME.atlassian.net/x", &b));
    assert!(is_allowed_external_url(
        "https://acme.atlassian.net:443/x",
        &b
    ));
    assert!(!is_allowed_external_url(
        "https://acme.atlassian.net:8443/x",
        &b
    ));
    assert!(!is_allowed_external_url("http://gitlab.intra/x", &b));
    assert!(!is_allowed_external_url(
        "https://user@acme.atlassian.net/",
        &b
    ));
    assert!(!is_allowed_external_url(
        "https://acme.atlassian.net/",
        &["not a url".into()]
    ));
}
