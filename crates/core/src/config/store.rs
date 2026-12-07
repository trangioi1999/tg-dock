//! `config.json` on disk: lenient load, atomic save.

use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use super::Config;

/// Reads and writes one config file.
#[derive(Debug, Clone)]
pub struct ConfigStore {
    path: PathBuf,
}

/// `config.json` → `config.json<suffix>` in the same directory.
fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name: OsString = path.file_name().map(OsString::from).unwrap_or_default();
    name.push(suffix);
    path.with_file_name(name)
}

impl ConfigStore {
    pub fn new(path: PathBuf) -> Self {
        ConfigStore { path }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The config, never failing:
    /// - no file (or unreadable) → defaults;
    /// - not JSON → the file is renamed to `config.json.bad` (kept for the user) and defaults are used;
    /// - JSON with some wrong keys → those keys get their defaults, the rest is kept.
    pub fn load(&self) -> Config {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(_) => return Config::default(),
        };
        // Bytes that are not UTF-8 count as a broken file too, so they are kept aside.
        let parsed = std::str::from_utf8(&bytes).ok().and_then(|text| {
            let text = text.strip_prefix('\u{feff}').unwrap_or(text);
            serde_json::from_str::<serde_json::Value>(text).ok()
        });
        match parsed {
            Some(value) => Config::from_value(&value),
            None => {
                // Best effort: if the rename fails the next save overwrites the bad file.
                let _ = fs::rename(&self.path, sibling(&self.path, ".bad"));
                Config::default()
            }
        }
    }

    /// Write atomically: `config.json.tmp`, flushed to disk, then renamed over `config.json`.
    pub fn save(&self, config: &Config) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            if !dir.as_os_str().is_empty() {
                fs::create_dir_all(dir)?;
            }
        }
        let mut text = serde_json::to_string_pretty(config).map_err(io::Error::other)?;
        text.push('\n');
        let tmp = sibling(&self.path, ".tmp");
        let result = (|| {
            let mut file = fs::File::create(&tmp)?;
            file.write_all(text.as_bytes())?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, &self.path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result
    }
}
