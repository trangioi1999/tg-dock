//! Append-only log file with rotation: `tg-dock.log`, `tg-dock.log.1` … `.<keep-1>`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const MAX_BYTES: u64 = 2 * 1024 * 1024;
pub const KEEP: usize = 5;

pub struct LogFile {
    path: PathBuf,
    max_bytes: u64,
    keep: usize,
    lock: Mutex<()>,
}

fn numbered(path: &Path, n: usize) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".{n}"));
    path.with_file_name(name)
}

impl LogFile {
    pub fn new(path: PathBuf) -> Self {
        Self::with_limits(path, MAX_BYTES, KEEP)
    }

    /// `keep` counts every file, the current one included.
    pub fn with_limits(path: PathBuf, max_bytes: u64, keep: usize) -> Self {
        LogFile {
            path,
            max_bytes,
            keep: keep.max(1),
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn rotate(&self) {
        let _ = fs::remove_file(numbered(&self.path, self.keep - 1));
        for n in (1..self.keep - 1).rev() {
            let _ = fs::rename(numbered(&self.path, n), numbered(&self.path, n + 1));
        }
        if self.keep > 1 {
            let _ = fs::rename(&self.path, numbered(&self.path, 1));
        } else {
            let _ = fs::remove_file(&self.path);
        }
    }

    /// Write one line (a timestamp is added). Failures are ignored: logging never breaks the app.
    pub fn write(&self, line: &str) {
        let _guard = self.lock.lock().expect("log lock");
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let size = fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        if size >= self.max_bytes {
            self.rotate();
        }
        if let Ok(mut f) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
        {
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let _ = writeln!(f, "{now} {}", line.replace('\n', "\n    "));
        }
    }
}
