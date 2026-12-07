//! tg-dock-core: business logic shared by the tg-dock app (and later the bot).
//! No dependency on Tauri or any UI code.

/// Version of the core crate.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub mod board;
pub mod config;
pub mod dates;
pub mod fte;
pub mod gitlab;
pub mod http;
pub mod jira;
pub mod logfile;
pub mod models;
pub mod options;
pub mod secrets;
pub mod semver;
pub mod task_tree;
pub mod text;
pub mod url_policy;
