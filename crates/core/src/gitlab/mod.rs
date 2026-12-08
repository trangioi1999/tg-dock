//! GitLab: REST client, mapping and loaders (dashboard, MRs, LinearB, deploy).

pub mod auto;
pub mod client;
pub mod dashboard;
pub mod deploy;
pub mod linearb;
pub mod mapper;
pub mod mr;
pub mod watch;

pub use client::GitLabClient;
