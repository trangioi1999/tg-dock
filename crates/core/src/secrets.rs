//! Tokens and keeping them out of logs (spec §4 "Token", §10).

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use regex::Regex;

/// Which token.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TokenKind {
    Jira,
    Gitlab,
    Github,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TokenKind::Jira => "jira",
            TokenKind::Gitlab => "gitlab",
            TokenKind::Github => "github",
        }
    }

    pub fn parse(s: &str) -> Option<TokenKind> {
        match s {
            "jira" => Some(TokenKind::Jira),
            "gitlab" => Some(TokenKind::Gitlab),
            "github" => Some(TokenKind::Github),
            _ => None,
        }
    }
}

/// Where tokens live: the OS keychain in the app, environment variables in a future bot.
pub trait TokenProvider: Send + Sync {
    fn get(&self, kind: TokenKind) -> Option<String>;
    /// Stores the trimmed token; an empty token clears it.
    fn set(&self, kind: TokenKind, token: &str) -> Result<(), String>;
    fn clear(&self, kind: TokenKind) -> Result<(), String>;
}

/// In-memory tokens (tests, mock mode).
#[derive(Default)]
pub struct MemoryTokens(Mutex<HashMap<TokenKind, String>>);

impl TokenProvider for MemoryTokens {
    fn get(&self, kind: TokenKind) -> Option<String> {
        self.0.lock().expect("tokens lock").get(&kind).cloned()
    }

    fn set(&self, kind: TokenKind, token: &str) -> Result<(), String> {
        let token = token.trim();
        if token.is_empty() {
            return self.clear(kind);
        }
        self.0
            .lock()
            .expect("tokens lock")
            .insert(kind, token.to_string());
        Ok(())
    }

    fn clear(&self, kind: TokenKind) -> Result<(), String> {
        self.0.lock().expect("tokens lock").remove(&kind);
        Ok(())
    }
}

static AUTH_HEADER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b(authorization|private-token)("?\s*[:=]\s*"?)(?:(?:basic|bearer|token)\s+)?[^\s",}]+"#).expect("valid regex")
});

/// Replace known secrets and the value of any `Authorization` / `PRIVATE-TOKEN` header with `***`.
/// Secrets shorter than 4 characters are ignored (they would mangle ordinary text).
pub fn redact(text: &str, secrets: &[String]) -> String {
    let mut out = AUTH_HEADER.replace_all(text, "$1$2***").into_owned();
    for secret in secrets.iter().map(|s| s.trim()).filter(|s| s.len() >= 4) {
        out = out.replace(secret, "***");
    }
    out
}

/// Every token the provider holds, for `redact`.
pub fn current_secrets(provider: &dyn TokenProvider) -> Vec<String> {
    [TokenKind::Jira, TokenKind::Gitlab, TokenKind::Github]
        .into_iter()
        .filter_map(|k| provider.get(k))
        .collect()
}
