//! Patch validation (`settings_patch`) and the cleaning helpers shared with `Config::from_value`.
//! Error messages are TaskPilot's (`VALIDATORS` in `task-pilot/src/config.ts`), word for word.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::{json, Map, Value};
use url::Url;

use super::{DeployComponentConfig, DeployPreset, RepoLink};
use crate::models::WeekdayId;

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("valid regex")
}

// `\w` in TaskPilot's JavaScript regexes is ASCII only; spelled out here.
static COMPONENT_NAME: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_.-]{1,64}$"));
static BRANCH_NAME: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_./-]{1,200}$"));
static GROUP_PATH: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_./-]+$"));
static ICON_NAME: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_-]{1,32}$"));
static HEX_COLOR: LazyLock<Regex> = LazyLock::new(|| re(r"^#[0-9A-Fa-f]{6}$"));
static REPO_NAME: LazyLock<Regex> =
    LazyLock::new(|| re(r"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$"));
static USERNAME: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_.-]{1,255}$"));
static MODEL: LazyLock<Regex> = LazyLock::new(|| re(r"^[A-Za-z0-9_.:\[\]-]{1,100}$"));

const DEFAULT_BRANCHES: [&str; 2] = ["develop", "master"];

/// Dotted keys `settings_patch` accepts, in a stable order. Tokens are never among them.
pub const PATCH_KEYS: &[&str] = &[
    "jira.deployment",
    "jira.baseUrl",
    "jira.email",
    "jira.jql",
    "jira.maxResults",
    "jira.readyForTestStatuses",
    "gitlab.baseUrl",
    "gitlab.groupIds",
    "gitlab.projectIds",
    "gitlab.crHistoryDays",
    "gitHost",
    "github.baseUrl",
    "github.repos",
    "github.includeDrafts",
    "sprint.boardId",
    "sprint.hoursPerDay",
    "sprint.workDays",
    "cache.ttlSeconds",
    "deploy.components",
    "deploy.branches",
    "deploy.presets",
    "deploy.autoRetry",
    "deploy.autoRunStages",
    "repos",
    "review.linearbBot",
    "review.worktreeRoot",
    "review.ide",
    "agent.default",
    "agent.maxParallel",
    "agent.timeoutMinutes",
    "agent.claude.model",
    "ui.theme",
    "system.tray",
    "system.launchAtLogin",
    "system.pollMinutes",
    "system.autoUpdate",
    "notify.linearbNew",
    "notify.agentDone",
    "notify.tagPipelineFailed",
    "notify.tagPipelineSuccess",
    "notify.tagPipelineManual",
    "notify.mrReviewNew",
];

/// Cleaned values by dotted key, plus one message per rejected key.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct ValidatedPatch {
    pub values: Map<String, Value>,
    pub errors: Vec<String>,
    /// The same messages, by the key they belong to (for showing them next to the field).
    pub field_errors: std::collections::BTreeMap<String, String>,
}

// ---------------------------------------------------------------------------
// Helpers shared with `Config::from_value`
// ---------------------------------------------------------------------------

/// A string value, trimmed.
pub(crate) fn str_of(v: &Value) -> Option<String> {
    v.as_str().map(|s| s.trim().to_string())
}

pub(crate) fn normalize_base_url_str(raw: &str) -> String {
    raw.trim().trim_end_matches('/').to_string()
}

/// Trimmed, without trailing slashes; "" when not a string.
pub(crate) fn normalize_base_url(v: &Value) -> String {
    v.as_str().map(normalize_base_url_str).unwrap_or_default()
}

pub fn is_valid_base_url(url: &str) -> bool {
    match Url::parse(url) {
        Ok(u) => {
            matches!(u.scheme(), "https" | "http") && u.host_str().is_some_and(|h| !h.is_empty())
        }
        Err(_) => false,
    }
}

/// A finite number clamped to `[min, max]`, or `fallback` when not a number.
pub(crate) fn num(v: &Value, fallback: f64, min: f64, max: f64) -> f64 {
    match v.as_f64() {
        Some(n) if n.is_finite() => n.clamp(min, max),
        _ => fallback,
    }
}

fn integer(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite() && n.fract() == 0.0)
}

/// Keep the first occurrence of each value.
pub(crate) fn unique<I: IntoIterator<Item = String>>(items: I) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in items {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

/// At most this many "Ready for test" statuses.
pub const MAX_STATUSES: usize = 20;

/// Jira status names: trimmed, no blanks, no duplicates ignoring case (the first spelling stays),
/// at most [`MAX_STATUSES`]; `[]` when not an array.
pub(crate) fn clean_statuses(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in clean_list(v) {
        if !out.iter().any(|x| x.to_lowercase() == s.to_lowercase()) {
            out.push(s);
        }
    }
    out.truncate(MAX_STATUSES);
    out
}

/// Strings of an array, trimmed, without blanks or duplicates; `[]` when not an array.
pub(crate) fn clean_list(v: &Value) -> Vec<String> {
    match v.as_array() {
        Some(items) => unique(
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
        ),
        None => Vec::new(),
    }
}

/// "owner/repo" on GitHub.
pub(crate) fn is_valid_repo(s: &str) -> bool {
    REPO_NAME.is_match(s)
}

pub(crate) fn trim_slashes(s: &str) -> String {
    s.trim().trim_matches('/').to_string()
}

/// A non-empty array of strings, as is.
pub(crate) fn string_list(v: &Value) -> Option<Vec<String>> {
    let items = v.as_array()?;
    if items.is_empty() {
        return None;
    }
    items
        .iter()
        .map(|s| s.as_str().map(str::to_string))
        .collect()
}

pub(crate) fn deploy_branches(v: &Value) -> Vec<String> {
    let Some(items) = v.as_array() else {
        return DEFAULT_BRANCHES.map(String::from).to_vec();
    };
    let branches = unique(
        items
            .iter()
            .filter_map(Value::as_str)
            .map(|b| b.trim().to_string())
            .filter(|b| BRANCH_NAME.is_match(b)),
    );
    if branches.is_empty() {
        DEFAULT_BRANCHES.map(String::from).to_vec()
    } else {
        branches
    }
}

fn has_space(s: &str) -> bool {
    s.chars().any(char::is_whitespace)
}

/// An optional string field: absent/null → `Ok(None)`, valid → `Ok(Some)`, anything else → `Err`.
fn optional_field(v: Option<&Value>, pattern: &Regex) -> Result<Option<String>, ()> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if pattern.is_match(s.trim()) => Ok(Some(s.trim().to_string())),
        _ => Err(()),
    }
}

/// Keep only well-formed components with unique names; `None` when any item is bad.
pub(crate) fn clean_components(v: &Value) -> Option<Vec<DeployComponentConfig>> {
    let mut result: Vec<DeployComponentConfig> = Vec::new();
    for item in v.as_array()? {
        let c = item.as_object()?;
        let text = |k: &str| c.get(k).and_then(Value::as_str).unwrap_or("");
        let name = text("name").trim().to_string();
        let project = trim_slashes(text("project"));
        let tag_prefix = text("tagPrefix").trim().to_string();
        if !COMPONENT_NAME.is_match(&name)
            || project.is_empty()
            || has_space(&project)
            || has_space(&tag_prefix)
        {
            return None;
        }
        if result.iter().any(|r| r.name == name) {
            return None;
        }
        let icon = optional_field(c.get("icon"), &ICON_NAME).ok()?;
        let color = optional_field(c.get("color"), &HEX_COLOR).ok()?;
        result.push(DeployComponentConfig {
            name,
            project,
            tag_prefix,
            icon,
            color,
        });
    }
    Some(result)
}

/// Presets with a name (unique, ≤ 64 chars) and component names; `None` when any item is bad.
pub(crate) fn clean_presets(v: &Value) -> Option<Vec<DeployPreset>> {
    let mut result: Vec<DeployPreset> = Vec::new();
    for item in v.as_array()? {
        let p = item.as_object()?;
        let name = p.get("name")?.as_str()?.trim().to_string();
        if name.is_empty() || name.chars().count() > 64 || result.iter().any(|r| r.name == name) {
            return None;
        }
        let mut components = Vec::new();
        for c in p.get("components")?.as_array()? {
            let c = c.as_str()?.trim();
            if !COMPONENT_NAME.is_match(c) {
                return None;
            }
            components.push(c.to_string());
        }
        result.push(DeployPreset {
            name,
            components: unique(components),
        });
    }
    Some(result)
}

/// Local repos: a path and a GitLab project each, unique by path; `None` when any item is bad.
pub(crate) fn clean_repos(v: &Value) -> Option<Vec<RepoLink>> {
    let mut result: Vec<RepoLink> = Vec::new();
    for item in v.as_array()? {
        let r = item.as_object()?;
        let path = r.get("path")?.as_str()?.trim().to_string();
        let project = trim_slashes(r.get("project")?.as_str()?);
        if path.is_empty() || project.is_empty() || has_space(&project) {
            return None;
        }
        if result.iter().any(|x| x.path == path) {
            return None;
        }
        result.push(RepoLink { path, project });
    }
    Some(result)
}

pub(crate) fn is_valid_username(s: &str) -> bool {
    USERNAME.is_match(s)
}

pub(crate) fn is_valid_model(s: &str) -> bool {
    MODEL.is_match(s)
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

type Checked = Result<Value, &'static str>;

fn check_bool(v: &Value) -> Checked {
    match v {
        Value::Bool(b) => Ok(json!(b)),
        _ => Err("Giá trị bật/tắt không hợp lệ."),
    }
}

fn check(key: &str, v: &Value) -> Checked {
    match key {
        "jira.deployment" => match v.as_str() {
            Some(s @ ("cloud" | "server")) => Ok(json!(s)),
            _ => Err("Loại triển khai Jira không hợp lệ."),
        },
        "jira.baseUrl" => {
            let url = normalize_base_url(v);
            if url.is_empty() || is_valid_base_url(&url) {
                Ok(json!(url))
            } else {
                Err("Base URL Jira phải bắt đầu bằng https:// hoặc http://.")
            }
        }
        "jira.email" => str_of(v).map(|s| json!(s)).ok_or("Email không hợp lệ."),
        "jira.jql" => str_of(v)
            .filter(|s| !s.is_empty())
            .map(|s| json!(s))
            .ok_or("JQL không được để trống."),
        "jira.maxResults" => integer(v)
            .filter(|n| (1.0..=1000.0).contains(n))
            .map(|n| json!(n as u64))
            .ok_or("Số task tối đa phải từ 1 đến 1000."),
        "jira.readyForTestStatuses" => match v.as_array() {
            Some(items) if items.iter().all(Value::is_string) => Ok(json!(clean_statuses(v))),
            _ => Err("Danh sách trạng thái không hợp lệ."),
        },
        "gitlab.crHistoryDays" => integer(v)
            .filter(|n| (7.0..=365.0).contains(n))
            .map(|n| json!(n as u64))
            .ok_or("Số ngày đọc CR phải từ 7 đến 365."),
        "gitlab.baseUrl" => {
            let url = normalize_base_url(v);
            if is_valid_base_url(&url) {
                Ok(json!(url))
            } else {
                Err("Base URL GitLab phải bắt đầu bằng https:// hoặc http://.")
            }
        }
        "gitHost" => match v.as_str() {
            Some(s @ ("gitlab" | "github")) => Ok(json!(s)),
            _ => Err("Git host phải là GitLab hoặc GitHub."),
        },
        "github.baseUrl" => {
            let url = normalize_base_url(v);
            if is_valid_base_url(&url) {
                Ok(json!(url))
            } else {
                Err("Địa chỉ GitHub phải bắt đầu bằng https:// hoặc http://.")
            }
        }
        "github.repos" => {
            let err = "Repo GitHub phải có dạng owner/repo.";
            let items = v.as_array().ok_or(err)?;
            let mut repos = Vec::new();
            for r in items {
                let r = trim_slashes(r.as_str().ok_or(err)?);
                if r.is_empty() {
                    continue;
                }
                if !is_valid_repo(&r) {
                    return Err(err);
                }
                repos.push(r);
            }
            Ok(json!(unique(repos)))
        }
        "github.includeDrafts" => v.as_bool().map(Value::Bool).ok_or("Giá trị bật/tắt không hợp lệ."),
        "gitlab.groupIds" => {
            let err = "GitLab group chỉ gồm chữ, số, dấu chấm, gạch ngang và gạch chéo.";
            let items = v.as_array().ok_or(err)?;
            let mut groups = Vec::new();
            for g in items {
                let g = g.as_str().ok_or(err)?;
                if !GROUP_PATH.is_match(g.trim()) {
                    return Err(err);
                }
                groups.push(trim_slashes(g));
            }
            Ok(json!(unique(groups.into_iter().filter(|g| !g.is_empty()))))
        }
        "gitlab.projectIds" => {
            let err = "Danh sách project không hợp lệ.";
            let items = v.as_array().ok_or(err)?;
            if !items.iter().all(Value::is_string) {
                return Err(err);
            }
            Ok(json!(clean_list(v)))
        }
        "sprint.boardId" => match v {
            Value::Null => Ok(Value::Null),
            _ => integer(v)
                .filter(|n| *n > 0.0 && *n <= 9_007_199_254_740_991.0)
                .map(|n| json!(n as u64))
                .ok_or("Board ID phải là số nguyên dương."),
        },
        "sprint.hoursPerDay" => v
            .as_f64()
            .filter(|n| (0.5..=24.0).contains(n))
            .map(|_| v.clone())
            .ok_or("Giờ chuẩn mỗi ngày phải từ 0,5 đến 24."),
        "sprint.workDays" => {
            let err = "Chọn ít nhất một ngày làm việc.";
            let items = v.as_array().filter(|a| !a.is_empty()).ok_or(err)?;
            let days: Option<Vec<WeekdayId>> = items
                .iter()
                .map(|d| d.as_str().and_then(WeekdayId::parse))
                .collect();
            let days = days.ok_or(err)?;
            let ordered: Vec<&str> = WeekdayId::ALL
                .into_iter()
                .filter(|d| days.contains(d))
                .map(WeekdayId::as_str)
                .collect();
            Ok(json!(ordered))
        }
        "cache.ttlSeconds" => v
            .as_f64()
            .filter(|n| (0.0..=86_400.0).contains(n))
            .map(|_| v.clone())
            .ok_or("TTL phải từ 0 đến 86400 giây."),
        "deploy.components" => clean_components(v)
            .map(|c| serde_json::to_value(c).expect("components serialize"))
            .ok_or(
                "Mỗi thành phần cần tên (không trùng) và repo; tiền tố tag (có thể để trống) không có khoảng trắng.",
            ),
        "deploy.branches" => {
            let err = "Danh sách nhánh deploy không hợp lệ.";
            let items = v.as_array().filter(|a| !a.is_empty()).ok_or(err)?;
            let mut branches = Vec::new();
            for b in items {
                let b = b.as_str().map(str::trim).ok_or(err)?;
                if !BRANCH_NAME.is_match(b) {
                    return Err(err);
                }
                branches.push(b.to_string());
            }
            Ok(json!(unique(branches)))
        }
        "deploy.autoRetry" => integer(v)
            .filter(|n| (0.0..=3.0).contains(n))
            .map(|n| json!(n as u64))
            .ok_or("Số lần tự chạy lại phải từ 0 đến 3."),
        "deploy.autoRunStages" => {
            let err = "Danh sách stage tự chạy không hợp lệ.";
            let items = v.as_array().ok_or(err)?;
            if !items.iter().all(Value::is_string) {
                return Err(err);
            }
            Ok(json!(clean_list(v)))
        }
        "deploy.presets" => clean_presets(v)
            .map(|p| serde_json::to_value(p).expect("presets serialize"))
            .ok_or("Mỗi bộ chọn nhanh cần tên (không trùng) và danh sách thành phần hợp lệ."),
        "repos" => clean_repos(v)
            .map(|r| serde_json::to_value(r).expect("repos serialize"))
            .ok_or("Mỗi repo trên máy cần đường dẫn thư mục (không trùng) và project GitLab."),
        "review.linearbBot" => str_of(v)
            .filter(|s| is_valid_username(s))
            .map(|s| json!(s))
            .ok_or("Username bot LinearB không hợp lệ."),
        "review.worktreeRoot" => str_of(v)
            .filter(|s| !s.is_empty())
            .map(|s| json!(s))
            .ok_or("Thư mục worktree không được để trống."),
        "review.ide" => match v.as_str() {
            Some(s) if super::IDES.contains(&s) => Ok(json!(s)),
            _ => Err("IDE không hợp lệ."),
        },
        "agent.default" => match v.as_str() {
            Some(s @ ("claude" | "kiro")) => Ok(json!(s)),
            _ => Err("Agent không hợp lệ."),
        },
        "agent.maxParallel" => integer(v)
            .filter(|n| (1.0..=3.0).contains(n))
            .map(|n| json!(n as u64))
            .ok_or("Số agent chạy song song phải từ 1 đến 3."),
        "agent.timeoutMinutes" => v
            .as_f64()
            .filter(|n| (1.0..=120.0).contains(n))
            .map(|_| v.clone())
            .ok_or("Thời gian tối đa của agent phải từ 1 đến 120 phút."),
        "agent.claude.model" => str_of(v)
            .filter(|s| is_valid_model(s))
            .map(|s| json!(s))
            .ok_or("Model của Claude không hợp lệ."),
        "ui.theme" => match v.as_str() {
            Some(s @ ("system" | "light" | "dark")) => Ok(json!(s)),
            _ => Err("Giao diện không hợp lệ."),
        },
        "system.pollMinutes" => integer(v)
            .filter(|n| (1.0..=120.0).contains(n))
            .map(|n| json!(n as u64))
            .ok_or("Chu kỳ kiểm tra phải từ 1 đến 120 phút."),
        "system.tray"
        | "system.launchAtLogin"
        | "system.autoUpdate"
        | "notify.linearbNew"
        | "notify.agentDone"
        | "notify.tagPipelineFailed"
        | "notify.tagPipelineSuccess"
        | "notify.tagPipelineManual"
        | "notify.mrReviewNew" => check_bool(v),
        _ => unreachable!("check() is only called for PATCH_KEYS"),
    }
}

/// Validate a settings patch coming from the UI. Unknown keys (tokens included) are rejected;
/// valid keys are kept even when others fail, like TaskPilot.
pub fn validate_patch(patch: &Value) -> ValidatedPatch {
    let Some(entries) = patch.as_object() else {
        return ValidatedPatch {
            values: Map::new(),
            errors: vec!["Dữ liệu cài đặt không hợp lệ.".to_string()],
            ..Default::default()
        };
    };
    let mut out = ValidatedPatch::default();
    for (key, raw) in entries {
        if !PATCH_KEYS.contains(&key.as_str()) {
            let message = format!("Không cho phép thay đổi \"{key}\".");
            out.errors.push(message.clone());
            out.field_errors.insert(key.clone(), message);
            continue;
        }
        match check(key, raw) {
            Ok(value) => {
                out.values.insert(key.clone(), value);
            }
            Err(message) => {
                out.errors.push(message.to_string());
                out.field_errors.insert(key.clone(), message.to_string());
            }
        }
    }
    out
}
