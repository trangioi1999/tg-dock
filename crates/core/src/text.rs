//! Jira keys in free text (branch names, commit titles).
//! Translated from `keyPattern` / `mentionsKey` in `task-pilot/src/shared/gitLinks.ts`.

use regex::Regex;

/// Matches the key as a whole token: `BB-1` does not match `BB-10` or `XBB-1`. Case-insensitive.
pub fn key_pattern(key: &str) -> Regex {
    // The regex crate has no lookahead: `(?![0-9])` becomes "a non-digit or the end".
    Regex::new(&format!(
        "(?i)(^|[^A-Za-z0-9]){}([^0-9]|$)",
        regex::escape(key)
    ))
    .expect("escaped key is a valid regex")
}

pub fn mentions_key(text: Option<&str>, key: &str) -> bool {
    match text {
        Some(t) if !t.is_empty() => key_pattern(key).is_match(t),
        _ => false,
    }
}
