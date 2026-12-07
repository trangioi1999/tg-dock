//! Tokens in the OS keychain (macOS Keychain, Windows Credential Manager, Linux keyutils):
//! service `tg-dock`, account `jira` / `gitlab`. Read once, then served from memory.

use std::collections::HashMap;
use std::sync::Mutex;

use tg_dock_core::secrets::{TokenKind, TokenProvider};

const SERVICE: &str = "tg-dock";

#[derive(Default)]
pub struct KeyringTokens {
    cache: Mutex<HashMap<TokenKind, Option<String>>>,
}

fn entry(kind: TokenKind) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, kind.as_str()).map_err(|e| e.to_string())
}

impl TokenProvider for KeyringTokens {
    fn get(&self, kind: TokenKind) -> Option<String> {
        let mut cache = self.cache.lock().expect("token cache");
        cache
            .entry(kind)
            .or_insert_with(|| {
                entry(kind)
                    .ok()
                    .and_then(|e| e.get_password().ok())
                    .filter(|t| !t.trim().is_empty())
            })
            .clone()
    }

    fn set(&self, kind: TokenKind, token: &str) -> Result<(), String> {
        let token = token.trim();
        if token.is_empty() {
            return self.clear(kind);
        }
        entry(kind)?
            .set_password(token)
            .map_err(|e| format!("Không lưu được token vào keychain: {e}"))?;
        self.cache
            .lock()
            .expect("token cache")
            .insert(kind, Some(token.to_string()));
        Ok(())
    }

    fn clear(&self, kind: TokenKind) -> Result<(), String> {
        match entry(kind)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(format!("Không xóa được token khỏi keychain: {e}")),
        }
        self.cache.lock().expect("token cache").insert(kind, None);
        Ok(())
    }
}
