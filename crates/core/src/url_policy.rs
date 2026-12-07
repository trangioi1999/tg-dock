//! Which URLs the UI may ask the app to open in the browser.
//! Translated from `task-pilot/src/core/urlPolicy.ts`.

use url::Url;

/// Allow only URLs on the same host as one of the configured base URLs.
/// https is always accepted on such a host; http only when that base URL itself uses http.
/// URLs carrying credentials are refused.
pub fn is_allowed_external_url(url: &str, allowed_base_urls: &[String]) -> bool {
    let Ok(target) = Url::parse(url) else {
        return false;
    };
    let scheme = target.scheme();
    if scheme != "https" && scheme != "http" {
        return false;
    }
    if !target.username().is_empty() || target.password().is_some() {
        return false;
    }
    let Some(target_host) = target.host_str() else {
        return false;
    };

    allowed_base_urls.iter().any(|base| {
        let Ok(allowed) = Url::parse(base) else {
            return false;
        };
        let Some(allowed_host) = allowed.host_str() else {
            return false;
        };
        if !allowed_host.eq_ignore_ascii_case(target_host) {
            return false;
        }
        // `port()` is None for the scheme's default port, like the JS `URL.port` "".
        if scheme == "https" {
            return if allowed.scheme() == "https" {
                allowed.port() == target.port()
            } else {
                true
            };
        }
        allowed.scheme() == "http" && allowed.port() == target.port()
    })
}
