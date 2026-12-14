//! GitHub: REST client and pull request loaders. Pull requests are mapped to the same models as
//! GitLab merge requests, so the Merge requests screen, Home and notices work for both hosts.

pub mod client;
pub mod pr;

pub use client::{api_url, GitHubClient};
