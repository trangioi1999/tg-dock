//! GitLab: REST client, mapping and loaders (dashboard, MRs, LinearB, deploy).

pub mod client;
pub mod dashboard;
pub mod mapper;

pub use client::GitLabClient;
