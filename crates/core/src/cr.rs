//! CRs (change requests): a Jira epic whose code lives on `cr/<EPIC>` branches. Feature MRs go
//! into `cr/<EPIC>`, then `cr/<EPIC>` (or a conflict-fix branch naming the epic) is merged into
//! `develop` and, often sprints later, into a `release/x.y` branch. This module tracks where each CR
//! is: still being built, in develop, waiting for release, or released, and in which sprint.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use futures::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

use crate::gitlab::mapper::{map_indexed_mr, st, string, uint};
use crate::gitlab::GitLabClient;
use crate::http::{to_ui_error, RequestError};
use crate::jira::mapper::parse_jira_time;
use crate::jira::JiraClient;
use crate::models::{IndexedMr, MrState, SourceCheck, UiError};

const CONCURRENCY: usize = 3;

/// Where a CR (or one repo of it) stands, in flow order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CrStage {
    /// Work on `cr/<EPIC>`, nothing proposed to develop yet.
    InProgress,
    /// An MR into develop is open.
    DevelopOpen,
    /// Merged into develop; no release MR yet.
    InDevelop,
    /// An MR into a release branch is open.
    ReleaseOpen,
    /// Merged into a release branch.
    Released,
}

/// A sprint of the configured board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CrSprint {
    #[ts(type = "number")]
    pub id: u64,
    pub name: String,
    /// "active", "closed" or "future".
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_at: Option<String>,
    /// Completion date when closed, else the planned end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub end_at: Option<String>,
}

/// One MR of a CR.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CrMr {
    pub reference: String,
    pub title: String,
    pub url: String,
    pub source_branch: String,
    pub target_branch: String,
    pub state: MrState,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub merged_at: Option<String>,
    /// Sprint the MR was merged in (or opened in, while it is open).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sprint: Option<String>,
}

/// A CR in one GitLab project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CrRepo {
    /// GitLab project path, e.g. "bb/payment-service".
    pub project: String,
    pub cr_branch: String,
    pub stage: CrStage,
    /// Feature MRs into the CR branch: merged / still open.
    pub merged_features: u32,
    pub open_features: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub develop: Option<CrMr>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release: Option<CrMr>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CrItem {
    /// Jira key of the epic, e.g. "PAY-400".
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub jira_status: Option<String>,
    /// Link to the epic on Jira (when Jira is set up).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub jira_url: Option<String>,
    /// The least advanced repo decides: a CR is released when every repo is.
    pub stage: CrStage,
    pub repos: Vec<CrRepo>,
    /// First MR of the CR (ISO 8601) and its sprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub started_sprint: Option<String>,
    /// Sprints in which feature MRs were merged into the CR branch.
    pub work_sprints: Vec<String>,
    /// When every repo was in develop (last develop merge) and its sprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub develop_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub develop_sprint: Option<String>,
    /// When every repo was in a release branch (last release merge), which branch, which sprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub released_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release_branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub released_sprint: Option<String>,
    /// Last change on any MR of the CR (ISO 8601).
    pub updated_at: String,
    /// GitLab usernames of everyone who opened an MR of the CR (for "my CRs").
    pub authors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CrData {
    pub items: Vec<CrItem>,
    #[ts(type = "number")]
    pub history_days: i64,
    /// Sprints of the board (empty without a board in Settings > Sprint).
    pub sprints: Vec<CrSprint>,
    /// Jira titles or sprints could not be read; the GitLab part is still shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub jira_error: Option<UiError>,
    /// Groups or projects that could not be read; they are skipped and the others still show.
    #[serde(default)]
    pub gitlab_errors: Vec<SourceCheck>,
}

/// Why a group or project of Settings → GitLab could not be read. A 404 on a group usually means
/// the user is not a member of it (GitLab hides private groups): say so, and point at a subgroup.
pub fn source_error(
    e: &RequestError,
    id: &str,
    group: bool,
    timeout: std::time::Duration,
) -> UiError {
    let what = if group { "group" } else { "project" };
    let mut ui = to_ui_error(e, &format!("GitLab ({what} {id})"), timeout);
    if e.status() == Some(404) {
        ui.message = if group {
            format!(
                "GitLab không thấy group \"{id}\" (404): sai tên, hoặc bạn không phải thành viên của group này. \
                 Vào Cài đặt → GitLab → Groups, đổi sang group con mà bạn có quyền xem (ví dụ {id}/<nhóm của bạn>)."
            )
        } else {
            format!(
                "GitLab không thấy project \"{id}\" (404): sai đường dẫn hoặc bạn không có quyền xem. Kiểm tra Cài đặt → GitLab."
            )
        };
    }
    ui
}

/// An MR as read from GitLab, with what the CR rules need beyond [`IndexedMr`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CrSourceMr {
    pub mr: IndexedMr,
    pub project: String,
    pub created_at: String,
    /// GitLab username of the MR's author.
    pub author: String,
}

impl CrSourceMr {
    pub fn from_raw(raw: &Value) -> Self {
        let mr = map_indexed_mr(raw);
        let project = mr
            .reference
            .split_once('!')
            .map(|(p, _)| p.to_string())
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| uint(raw, "project_id").to_string());
        Self {
            mr,
            project,
            created_at: string(raw, "created_at"),
            author: raw
                .get("author")
                .map(|a| string(a, "username"))
                .unwrap_or_default(),
        }
    }
}

/// "cr/PAY-400" or "cr/PAY-400-refund" → "PAY-400".
pub fn cr_key(branch: &str) -> Option<String> {
    let rest = branch
        .get(..3)
        .filter(|p| p.eq_ignore_ascii_case("cr/"))
        .map(|_| &branch[3..])?;
    let bytes = rest.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_alphanumeric() {
        i += 1;
    }
    if i < 2 || !bytes[0].is_ascii_alphabetic() || bytes.get(i) != Some(&b'-') {
        return None;
    }
    let mut j = i + 1;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    if j == i + 1 || bytes.get(j).is_some_and(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    Some(rest[..j].to_ascii_uppercase())
}

/// `key` appears in `text` as a whole token (BB-1 does not match BB-10).
pub fn mentions_key(text: &str, key: &str) -> bool {
    let (t, k) = (text.to_ascii_uppercase(), key.to_ascii_uppercase());
    let tb = t.as_bytes();
    let mut from = 0;
    while let Some(pos) = t[from..].find(&k) {
        let start = from + pos;
        let end = start + k.len();
        let before_ok = start == 0 || !tb[start - 1].is_ascii_alphanumeric();
        let after_ok = tb.get(end).is_none_or(|b| !b.is_ascii_digit());
        if before_ok && after_ok {
            return true;
        }
        from = start + 1;
    }
    false
}

fn is_release(branch: &str) -> bool {
    branch.starts_with("release/")
}

fn time(iso: &str) -> Option<DateTime<Utc>> {
    parse_jira_time(iso)
}

/// The sprint whose dates contain `at`.
pub fn sprint_at(sprints: &[CrSprint], at: &str) -> Option<String> {
    let t = time(at)?;
    sprints
        .iter()
        .filter(|s| {
            let start = s.start_at.as_deref().and_then(time);
            let end = s.end_at.as_deref().and_then(time);
            start.is_some_and(|a| a <= t) && end.is_none_or(|b| t <= b)
        })
        // Overlapping sprints: the one that started last.
        .max_by_key(|s| s.start_at.clone())
        .map(|s| s.name.clone())
}

fn cr_mr(m: &CrSourceMr, sprints: &[CrSprint]) -> CrMr {
    let at = m.mr.merged_at.as_deref().unwrap_or(&m.created_at);
    CrMr {
        reference: m.mr.reference.clone(),
        title: m.mr.title.clone(),
        url: m.mr.url.clone(),
        source_branch: m.mr.source_branch.clone(),
        target_branch: m.mr.target_branch.clone(),
        state: m.mr.state,
        created_at: m.created_at.clone(),
        merged_at: m.mr.merged_at.clone(),
        sprint: sprint_at(sprints, at),
    }
}

/// The MR that says most about an integration step: the last merged one, else the newest open one.
fn best<'a>(mrs: impl Iterator<Item = &'a CrSourceMr>) -> Option<&'a CrSourceMr> {
    let mrs: Vec<&CrSourceMr> = mrs.collect();
    mrs.iter()
        .filter(|m| m.mr.state == MrState::Merged)
        .max_by(|a, b| a.mr.merged_at.cmp(&b.mr.merged_at))
        .or_else(|| {
            mrs.iter()
                .filter(|m| m.mr.state == MrState::Opened)
                .max_by(|a, b| a.mr.updated_at.cmp(&b.mr.updated_at))
        })
        .copied()
}

fn repo_stage(develop: Option<&CrSourceMr>, release: Option<&CrSourceMr>) -> CrStage {
    match (develop.map(|m| m.mr.state), release.map(|m| m.mr.state)) {
        (_, Some(MrState::Merged)) => CrStage::Released,
        (_, Some(MrState::Opened)) => CrStage::ReleaseOpen,
        (Some(MrState::Merged), _) => CrStage::InDevelop,
        (Some(MrState::Opened), _) => CrStage::DevelopOpen,
        _ => CrStage::InProgress,
    }
}

/// Group MRs into CRs. `jira` gives (summary, status) by key.
pub fn build_crs(
    mrs: &[CrSourceMr],
    sprints: &[CrSprint],
    jira: &HashMap<String, (String, String)>,
) -> Vec<CrItem> {
    // (key, project) → CR branch name, from any MR touching a cr/<KEY> branch.
    let mut repos: BTreeMap<(String, String), String> = BTreeMap::new();
    for m in mrs {
        for b in [&m.mr.source_branch, &m.mr.target_branch] {
            if let Some(k) = cr_key(b) {
                repos
                    .entry((k, m.project.clone()))
                    .or_insert_with(|| b.clone());
            }
        }
    }
    let mut by_key: BTreeMap<String, Vec<CrRepo>> = BTreeMap::new();
    let mut all_of: HashMap<String, Vec<&CrSourceMr>> = HashMap::new();
    for ((key, project), branch) in &repos {
        let in_project = || mrs.iter().filter(move |m| &m.project == project);
        let features: Vec<&CrSourceMr> = in_project()
            .filter(|m| cr_key(&m.mr.target_branch).as_deref() == Some(key.as_str()))
            .collect();
        // Into develop / release: from the CR branch, or a fix branch naming the epic.
        let integrates = |m: &&CrSourceMr| {
            let src = &m.mr.source_branch;
            match cr_key(src) {
                Some(k) => &k == key,
                None => mentions_key(src, key),
            }
        };
        let develop = best(
            in_project()
                .filter(|m| m.mr.target_branch == "develop")
                .filter(integrates),
        );
        let release = best(
            in_project()
                .filter(|m| is_release(&m.mr.target_branch))
                .filter(integrates),
        );
        let all = all_of.entry(key.clone()).or_default();
        all.extend(features.iter().copied());
        all.extend(develop.iter().copied());
        all.extend(release.iter().copied());
        by_key.entry(key.clone()).or_default().push(CrRepo {
            project: project.clone(),
            cr_branch: branch.clone(),
            stage: repo_stage(develop, release),
            merged_features: features
                .iter()
                .filter(|m| m.mr.state == MrState::Merged)
                .count() as u32,
            open_features: features
                .iter()
                .filter(|m| m.mr.state == MrState::Opened)
                .count() as u32,
            develop: develop.map(|m| cr_mr(m, sprints)),
            release: release.map(|m| cr_mr(m, sprints)),
        });
    }

    let mut items: Vec<CrItem> = by_key
        .into_iter()
        .map(|(key, repos)| {
            let all = all_of.remove(&key).unwrap_or_default();
            let stage = repos
                .iter()
                .map(|r| r.stage)
                .min()
                .unwrap_or(CrStage::InProgress);
            let started_at = all.iter().map(|m| m.created_at.clone()).min();
            let updated_at = all
                .iter()
                .map(|m| m.mr.updated_at.clone())
                .max()
                .unwrap_or_default();
            let mut authors: Vec<String> = all
                .iter()
                .map(|m| m.author.clone())
                .filter(|a| !a.is_empty())
                .collect();
            authors.sort();
            authors.dedup();
            let mut work_sprints: Vec<String> = Vec::new();
            let mut feature_merges: Vec<&String> = all
                .iter()
                .filter(|m| cr_key(&m.mr.target_branch).as_deref() == Some(key.as_str()))
                .filter_map(|m| m.mr.merged_at.as_ref())
                .collect();
            feature_merges.sort();
            for at in feature_merges {
                if let Some(s) = sprint_at(sprints, at) {
                    if !work_sprints.contains(&s) {
                        work_sprints.push(s);
                    }
                }
            }
            let merged_at = |pick: fn(&CrRepo) -> Option<&CrMr>| {
                repos
                    .iter()
                    .map(|r| {
                        pick(r)
                            .filter(|m| m.state == MrState::Merged)
                            .and_then(|m| m.merged_at.clone())
                    })
                    .collect::<Option<Vec<String>>>()
                    .and_then(|v| v.into_iter().max())
            };
            let develop_at = (stage >= CrStage::InDevelop)
                .then(|| merged_at(|r| r.develop.as_ref()))
                .flatten();
            let released_at = (stage == CrStage::Released)
                .then(|| merged_at(|r| r.release.as_ref()))
                .flatten();
            let release_branch = released_at.as_ref().and_then(|at| {
                repos
                    .iter()
                    .filter_map(|r| r.release.as_ref())
                    .find(|m| m.merged_at.as_ref() == Some(at))
                    .map(|m| m.target_branch.clone())
            });
            let (summary, jira_status) = match jira.get(&key) {
                Some((s, st)) => (Some(s.clone()), Some(st.clone())),
                None => (None, None),
            };
            CrItem {
                started_sprint: started_at.as_deref().and_then(|at| sprint_at(sprints, at)),
                develop_sprint: develop_at.as_deref().and_then(|at| sprint_at(sprints, at)),
                released_sprint: released_at.as_deref().and_then(|at| sprint_at(sprints, at)),
                key,
                summary,
                jira_status,
                jira_url: None,
                stage,
                repos,
                started_at,
                work_sprints,
                develop_at,
                released_at,
                release_branch,
                updated_at,
                authors,
            }
        })
        .collect();
    // Not released first, then most recently active.
    items.sort_by(|a, b| {
        (a.stage == CrStage::Released)
            .cmp(&(b.stage == CrStage::Released))
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    items
}

pub fn map_sprint(raw: &Value) -> CrSprint {
    CrSprint {
        id: uint(raw, "id"),
        name: string(raw, "name"),
        state: string(raw, "state"),
        start_at: st(raw, "startDate").map(str::to_string),
        end_at: st(raw, "completeDate")
            .or_else(|| st(raw, "endDate"))
            .map(str::to_string),
    }
}

pub struct CrLoadOptions<'a> {
    pub group_ids: &'a [String],
    pub project_ids: &'a [String],
    /// Jira client when Jira is set up; titles and sprints are skipped without it.
    pub jira: Option<&'a JiraClient>,
    pub board_id: Option<u64>,
    /// Jira base URL for epic links.
    pub jira_base_url: &'a str,
    pub now: DateTime<Utc>,
    /// How far back MRs are read (Settings → GitLab; a CR can wait sprints for its release).
    pub history_days: u32,
}

/// Read MRs of the last `history_days` days, the board's sprints and the epics' titles.
pub async fn load_crs(
    gitlab: &GitLabClient,
    options: &CrLoadOptions<'_>,
    cancel: &CancellationToken,
) -> Result<CrData, RequestError> {
    let since = (options.now - Duration::days(i64::from(options.history_days)))
        .to_rfc3339_opts(SecondsFormat::Millis, true);
    let since = since.as_str();
    let sources: Vec<(String, bool)> = if !options.group_ids.is_empty() {
        options
            .group_ids
            .iter()
            .map(|g| (g.clone(), true))
            .collect()
    } else {
        options
            .project_ids
            .iter()
            .map(|p| (p.clone(), false))
            .collect()
    };
    let timeout = gitlab.http().timeout();
    // One group or project that fails (wrong name, no access) does not hide the others.
    let merge_requests = stream::iter(sources)
        .map(|(id, group)| async move {
            let result = if group {
                gitlab.group_merge_requests(&id, since, cancel).await
            } else {
                gitlab.project_merge_requests(&id, since, cancel).await
            };
            (id, group, result)
        })
        .buffered(CONCURRENCY)
        .collect::<Vec<_>>();
    // The board's sprints do not depend on the MRs: read them at the same time.
    let board_sprints = async {
        match (options.jira, options.board_id.filter(|b| *b > 0)) {
            (Some(jira), Some(board)) => Some(jira.board_sprints(board, cancel).await),
            _ => None,
        }
    };
    let (lists, sprint_list) = tokio::join!(merge_requests, board_sprints);
    let mut seen = HashSet::new();
    let mut mrs = Vec::new();
    let mut gitlab_errors = Vec::new();
    for (id, group, result) in lists {
        let list = match result {
            Ok(list) => list,
            Err(e) if e.is_cancelled() => return Err(e),
            Err(e) => {
                gitlab_errors.push(SourceCheck {
                    error: Some(source_error(&e, &id, group, timeout)),
                    id,
                    group,
                });
                continue;
            }
        };
        for raw in list {
            let m = CrSourceMr::from_raw(&raw);
            if seen.insert((m.mr.project_id, m.mr.iid)) {
                mrs.push(m);
            }
        }
    }
    let keys: Vec<String> = {
        let mut k: Vec<String> = mrs
            .iter()
            .flat_map(|m| [cr_key(&m.mr.source_branch), cr_key(&m.mr.target_branch)])
            .flatten()
            .collect();
        k.sort();
        k.dedup();
        k
    };

    let mut jira_error = None;
    let mut sprints = Vec::new();
    let mut titles = HashMap::new();
    match sprint_list {
        Some(Ok(list)) => sprints = list.iter().map(map_sprint).collect(),
        Some(Err(e)) if e.is_cancelled() => return Err(e),
        Some(Err(e)) => jira_error = Some(to_ui_error(&e, "Jira (sprint)", timeout)),
        None => {}
    }
    if let Some(jira) = options.jira {
        // Epic titles, 50 keys per search, a few searches at once.
        let searches: Vec<Result<Vec<Value>, RequestError>> =
            stream::iter(keys.chunks(50).map(<[String]>::to_vec).collect::<Vec<_>>())
                .map(|chunk: Vec<String>| async move {
                    let jql = format!("key in ({})", chunk.join(","));
                    jira.search_issues(&jql, chunk.len(), &["summary", "status"], cancel)
                        .await
                })
                .buffered(CONCURRENCY)
                .collect()
                .await;
        for result in searches {
            match result {
                Ok(issues) => {
                    for i in issues {
                        let f = i.get("fields");
                        titles.insert(
                            string(&i, "key"),
                            (
                                f.map(|f| string(f, "summary")).unwrap_or_default(),
                                f.and_then(|f| f.get("status"))
                                    .map(|s| string(s, "name"))
                                    .unwrap_or_default(),
                            ),
                        );
                    }
                }
                Err(e) if e.is_cancelled() => return Err(e),
                // A deleted or hidden key fails the whole JQL: keep going without titles.
                Err(e) => jira_error = Some(to_ui_error(&e, "Jira (epic)", timeout)),
            }
        }
    }
    let mut items = build_crs(&mrs, &sprints, &titles);
    let base = options.jira_base_url.trim_end_matches('/');
    if options.jira.is_some() && !base.is_empty() {
        for c in &mut items {
            c.jira_url = Some(format!("{base}/browse/{}", c.key));
        }
    }
    Ok(CrData {
        items,
        history_days: i64::from(options.history_days),
        sprints,
        jira_error,
        gitlab_errors,
    })
}
