//! Data models shared by the core, the app and the UI.
//!
//! Translated from `task-pilot/src/core/models.ts` and extended per spec §5. Every type here
//! derives `TS`; `cargo test -p tg-dock-core` writes the TypeScript bindings to
//! `ui/src/bindings/` (see `.cargo/config.toml`). JSON field names and string values match
//! TaskPilot exactly so the reused UI components keep working.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// `[major, minor, patch]`.
pub type Version = [u32; 3];

// ---------------------------------------------------------------------------
// Small enums
// ---------------------------------------------------------------------------

/// Data sources the board loads independently.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SourceId {
    Jira,
    Gitlab,
    Mr,
    Linearb,
    Sprint,
    Deploy,
    Cr,
}

/// Literal `"jira"` tag on Jira items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum JiraSource {
    #[default]
    #[serde(rename = "jira")]
    Jira,
}

/// Literal `"gitlab"` tag on GitLab items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum GitLabSource {
    #[default]
    #[serde(rename = "gitlab")]
    Gitlab,
    #[serde(rename = "github")]
    Github,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum StatusCategory {
    Todo,
    Inprogress,
    Done,
    Unknown,
}

/// Position in the Jira hierarchy: Epic → standard issue (Story/Task/Bug) → Sub-task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum IssueLevel {
    Epic,
    Standard,
    Subtask,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum PipelineStatus {
    Success,
    Failed,
    Running,
    Pending,
    Canceled,
    Skipped,
    Manual,
    Unknown,
}

/// Day of the week as stored in `sprint.workDays`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum WeekdayId {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

impl WeekdayId {
    pub const ALL: [WeekdayId; 7] = [
        WeekdayId::Mon,
        WeekdayId::Tue,
        WeekdayId::Wed,
        WeekdayId::Thu,
        WeekdayId::Fri,
        WeekdayId::Sat,
        WeekdayId::Sun,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            WeekdayId::Mon => "mon",
            WeekdayId::Tue => "tue",
            WeekdayId::Wed => "wed",
            WeekdayId::Thu => "thu",
            WeekdayId::Fri => "fri",
            WeekdayId::Sat => "sat",
            WeekdayId::Sun => "sun",
        }
    }

    pub fn parse(s: &str) -> Option<WeekdayId> {
        WeekdayId::ALL.into_iter().find(|d| d.as_str() == s)
    }
}

/// Which part of a version a new tag increments.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Bump {
    Patch,
    Minor,
    Major,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum UiErrorKind {
    Config,
    Auth,
    Forbidden,
    NotFound,
    RateLimit,
    Timeout,
    Network,
    Http,
    Parse,
    /// The resource changed since it was shown (GitLab 409).
    Conflict,
}

// ---------------------------------------------------------------------------
// Jira
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskItem {
    pub source: JiraSource,
    pub key: String,
    pub title: String,
    pub status: String,
    pub status_category: StatusCategory,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub priority: Option<String>,
    #[serde(default, rename = "type", skip_serializing_if = "Option::is_none")]
    #[ts(optional, rename = "type")]
    pub issue_type: Option<String>,
    pub level: IssueLevel,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub assignee: Option<String>,
    /// ISO 8601.
    pub updated_at: String,
    /// Local date "YYYY-MM-DD", when a due date is set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub due_date: Option<NaiveDate>,
    /// Time logged by everyone, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub time_spent_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub original_estimate_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub remaining_estimate_seconds: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskTreeNode {
    pub key: String,
    pub children: Vec<TaskTreeNode>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JiraData {
    /// Every issue shown: my JQL results plus their parents and sibling sub-tasks.
    pub issues: std::collections::HashMap<String, TaskItem>,
    /// Keys returned by my JQL, in JQL order.
    pub mine: Vec<String>,
    /// Epic → standard → sub-task. Roots are epics first, then issues without an epic.
    pub tree: Vec<TaskTreeNode>,
}

// ---------------------------------------------------------------------------
// GitLab
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PipelineRef {
    /// Normalized status used for icons and colors.
    pub status: PipelineStatus,
    /// Raw GitLab status, e.g. "waiting_for_resource".
    pub raw_status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub url: Option<String>,
}

/// Role of the current user on a merge request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum MrRole {
    Author,
    Assignee,
    Reviewer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UserRef {
    pub username: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Approvals {
    pub approved_by: Vec<UserRef>,
    /// Only on GitLab Premium; hidden in the UI when missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub required: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub left: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DiffStat {
    pub files: u32,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MergeRequestItem {
    pub source: GitLabSource,
    #[ts(type = "number")]
    pub id: u64,
    #[ts(type = "number")]
    pub iid: u64,
    #[ts(type = "number")]
    pub project_id: u64,
    /// e.g. "group/project!12".
    pub reference: String,
    pub title: String,
    pub draft: bool,
    pub source_branch: String,
    pub target_branch: String,
    /// Roles of the current user on this MR.
    pub roles: Vec<MrRole>,
    /// ISO 8601.
    pub updated_at: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pipeline: Option<PipelineRef>,
    #[serde(default)]
    pub approved_by_me: bool,
    #[serde(default)]
    pub approvals: Approvals,
    #[serde(default)]
    pub reviewers: Vec<UserRef>,
    #[serde(default)]
    pub unresolved_threads: u32,
    /// Unresolved LinearB threads (0 when the MR is not mine).
    #[serde(default)]
    pub linearb_open: u32,
    #[serde(default)]
    pub head_sha: String,
    /// Present once the detail has been loaded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub changes: Option<DiffStat>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub author: Option<UserRef>,
    /// Comments (not system notes) on the MR, as GitLab counts them.
    #[serde(default)]
    pub user_notes_count: u32,
    /// Latest comments by other people on an MR I opened or am assigned to, newest first
    /// (empty on MRs I only review). Background notices diff these between loads.
    #[serde(default)]
    pub recent_comments: Vec<NoteRef>,
    /// "opened", "merged", "closed" or "locked".
    #[serde(default)]
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub merged_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub merged_by: Option<UserRef>,
    /// The MR is set to squash on merge (GitLab's "Squash commits" on the MR, or the
    /// project's enforced setting).
    #[serde(default)]
    pub squash: bool,
    /// The MR is set to delete its source branch on merge.
    #[serde(default)]
    pub remove_source_branch: bool,
}

/// What the "All MRs" tab asks GitLab for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrQuery {
    /// "merged", "opened", "closed" or "all".
    pub state: String,
    /// "everyone", "mine" (I opened it) or "reviewed" (I am a reviewer).
    pub who: String,
    #[serde(default)]
    pub search: String,
    /// 1-based.
    pub page: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrSearchResult {
    pub items: Vec<MergeRequestItem>,
    /// GitLab has another page.
    pub more: bool,
    /// Groups or projects of Settings → GitLab that could not be searched.
    pub skipped: Vec<SourceCheck>,
}

/// A group or project of Settings → GitLab, and whether GitLab lets me read it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceCheck {
    /// Its path, as written in Settings.
    pub id: String,
    /// A group (else a project).
    pub group: bool,
    /// Why it cannot be read; `None` when it can.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
}

/// One comment on an MR, as much as a notice needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NoteRef {
    #[ts(type = "number")]
    pub id: u64,
    pub author: UserRef,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PipelineItem {
    pub source: GitLabSource,
    #[ts(type = "number")]
    pub id: u64,
    /// Normalized status used for icons and colors.
    pub status: PipelineStatus,
    /// Raw GitLab status, e.g. "waiting_for_resource".
    pub raw_status: String,
    #[serde(rename = "ref")]
    #[ts(rename = "ref")]
    pub git_ref: String,
    pub sha: String,
    /// ISO 8601.
    pub updated_at: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProjectPipelines {
    /// The project ID or path as configured.
    pub project: String,
    /// Link to the project's pipeline list, when it can be derived.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub url: Option<String>,
    pub pipelines: Vec<PipelineItem>,
    /// Set when this single project failed to load.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum MrState {
    Opened,
    Merged,
    Closed,
    Locked,
}

/// A merge request from the group/project index, used to link Git work to Jira keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct IndexedMr {
    #[ts(type = "number")]
    pub iid: u64,
    #[ts(type = "number")]
    pub project_id: u64,
    /// e.g. "group/project!12".
    pub reference: String,
    pub title: String,
    pub source_branch: String,
    pub target_branch: String,
    pub state: MrState,
    pub draft: bool,
    pub has_conflicts: bool,
    /// Review threads that block merging are still open.
    pub unresolved_threads: bool,
    /// ISO 8601.
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub merged_at: Option<String>,
    pub url: String,
}

/// One of my pushes (GitLab events API).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PushInfo {
    #[ts(type = "number")]
    pub project_id: u64,
    pub branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commit_title: Option<String>,
    pub commit_count: u32,
    /// ISO 8601.
    pub at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum LinkScope {
    Group,
    Projects,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GitLabData {
    pub merge_requests: Vec<MergeRequestItem>,
    pub projects: Vec<ProjectPipelines>,
    /// Recent MRs of the configured group (or projects), for linking by Jira key.
    pub mr_index: Vec<IndexedMr>,
    /// My pushes over the last weeks.
    pub pushes: Vec<PushInfo>,
    /// Where `mrIndex` came from; "none" when neither a group nor projects are configured.
    pub link_scope: LinkScope,
    /// Set when the index or pushes could not be loaded (the rest still works).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub link_error: Option<UiError>,
}

/// An unresolved review thread on a merge request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReviewThread {
    pub id: String,
    pub author: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub line: Option<u32>,
    /// ISO 8601.
    pub created_at: String,
    pub replies: u32,
    pub resolved: bool,
}

// ---------------------------------------------------------------------------
// Sprint
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorklogEntry {
    pub issue_key: String,
    pub issue_title: String,
    pub hours: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub comment: Option<String>,
    /// ISO 8601.
    pub started_at: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SprintDayStatus {
    Full,
    Short,
    Today,
    Future,
    Off,
}

/// A task I logged time on during one day, and whether it counts toward that day's FTE.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DayTask {
    pub issue_key: String,
    pub issue_title: String,
    pub hours: f64,
    /// In the sprint, directly or through its parent.
    pub in_sprint: bool,
    /// I pushed code mentioning the key on that day.
    pub pushed: bool,
    pub branches: Vec<String>,
    pub counted: bool,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SprintDay {
    /// Local date, YYYY-MM-DD.
    pub date: NaiveDate,
    /// 1 = Monday … 7 = Sunday.
    pub weekday: u32,
    pub is_work_day: bool,
    pub is_today: bool,
    pub is_future: bool,
    pub hours: f64,
    /// null for future days, or when FTE cannot be computed (no GitLab data).
    pub fte: Option<f64>,
    pub status: SprintDayStatus,
    /// Hours missing to reach the standard day (only for past work days).
    pub short_by: f64,
    pub entries: Vec<WorklogEntry>,
    pub tasks: Vec<DayTask>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SprintTotals {
    /// Hours logged from sprint start through today.
    pub logged_hours: f64,
    pub today_hours: f64,
    /// Completed work days (before today).
    pub past_work_days: u32,
    pub remaining_work_days: u32,
    pub total_work_days: u32,
    /// Standard hours for completed work days.
    pub expected_hours_to_date: f64,
    /// Standard hours for the whole sprint.
    pub expected_hours_sprint: f64,
    /// Average daily FTE over completed work days; null when unknown.
    pub fte_to_date: Option<f64>,
    /// Provisional FTE for today.
    pub fte_today: Option<f64>,
    /// Completed work days with FTE 0.
    pub zero_fte_days: u32,
    pub short_days: u32,
    pub short_hours: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SprintInfo {
    #[ts(type = "number")]
    pub id: u64,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub goal: Option<String>,
    /// Local date, YYYY-MM-DD.
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    #[ts(type = "number")]
    pub board_id: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SprintReport {
    pub sprint: SprintInfo,
    pub hours_per_day: f64,
    pub days: Vec<SprintDay>,
    pub totals: SprintTotals,
    /// Description of the FTE formula, shown in the UI.
    pub fte_formula: String,
    /// False when GitLab push data was not available, so FTE could not be computed.
    pub fte_available: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub fte_note: Option<String>,
    /// Issues of the whole sprint (not only mine), for the burndown. Sub-tasks are left out.
    #[serde(default)]
    pub burndown: Vec<BurndownIssue>,
    /// Name of the board's story point field ("Story Points"); `None` when the board does not
    /// estimate in points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub points_field: Option<String>,
    /// Every issue of the sprint, sub-tasks included (for "Ready for test").
    #[serde(default)]
    pub issues: Vec<SprintIssue>,
}

/// One issue of the active sprint, whoever it is assigned to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SprintIssue {
    pub key: String,
    pub summary: String,
    /// "Story", "Bug", "Sub-task"...
    pub issue_type: String,
    pub subtask: bool,
    /// Workflow status name, e.g. "Ready for test".
    pub status: String,
    pub status_category: StatusCategory,
    /// Display name of the assignee.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub assignee: Option<String>,
    /// Assigned to me.
    pub mine: bool,
    pub url: String,
}

/// One sprint issue as the burndown needs it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BurndownIssue {
    pub key: String,
    pub summary: String,
    pub status: String,
    /// Local date the issue reached a done-category status; `None` while it is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done_on: Option<NaiveDate>,
    /// Created after the sprint started: the day it joined the scope. `None` means "from the start".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub added_on: Option<NaiveDate>,
    /// Original estimate including sub-tasks, in hours.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub estimate_hours: Option<f64>,
    /// Story points, from the board's estimation field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub points: Option<f64>,
    /// Assigned to me.
    pub mine: bool,
    pub url: String,
}

// ---------------------------------------------------------------------------
// Errors and source state
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UiError {
    pub kind: UiErrorKind,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub status: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub retry_after_seconds: Option<u32>,
}

/// Which required setting or token is missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum MissingItemId {
    #[serde(rename = "jira.baseUrl")]
    JiraBaseUrl,
    #[serde(rename = "jira.email")]
    JiraEmail,
    #[serde(rename = "jira.token")]
    JiraToken,
    #[serde(rename = "gitlab.baseUrl")]
    GitlabBaseUrl,
    #[serde(rename = "gitlab.token")]
    GitlabToken,
    #[serde(rename = "github.baseUrl")]
    GithubBaseUrl,
    #[serde(rename = "github.token")]
    GithubToken,
    #[serde(rename = "sprint.boardId")]
    SprintBoardId,
    #[serde(rename = "deploy.components")]
    DeployComponents,
}

impl MissingItemId {
    pub fn as_str(self) -> &'static str {
        match self {
            MissingItemId::JiraBaseUrl => "jira.baseUrl",
            MissingItemId::JiraEmail => "jira.email",
            MissingItemId::JiraToken => "jira.token",
            MissingItemId::GitlabBaseUrl => "gitlab.baseUrl",
            MissingItemId::GitlabToken => "gitlab.token",
            MissingItemId::GithubBaseUrl => "github.baseUrl",
            MissingItemId::GithubToken => "github.token",
            MissingItemId::SprintBoardId => "sprint.boardId",
            MissingItemId::DeployComponents => "deploy.components",
        }
    }
}

impl PartialEq<&str> for MissingItemId {
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}

/// How to fix a missing item from the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MissingAction {
    OpenSettings,
    SetJiraToken,
    SetGitLabToken,
    SetGitHubToken,
}

/// A required setting or token that is not set yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MissingItem {
    pub id: MissingItemId,
    pub label: String,
    /// How to fix it from the dashboard.
    pub action: MissingAction,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SourceStatus {
    Idle,
    Loading,
    Ready,
    Error,
    Unconfigured,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceState<T> {
    pub status: SourceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub data: Option<T>,
    /// ISO 8601 time the data was fetched.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub missing: Option<Vec<MissingItem>>,
}

impl<T> Default for SourceState<T> {
    fn default() -> Self {
        SourceState {
            status: SourceStatus::Idle,
            data: None,
            updated_at: None,
            error: None,
            missing: None,
        }
    }
}

/// The three MR tabs of the current user. Each MR sits in one tab: reviewer, then assignee, then author.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MergeRequestLists {
    /// Not yet approved by me first, then newest update.
    pub review: Vec<MergeRequestItem>,
    pub assigned: Vec<MergeRequestItem>,
    pub created: Vec<MergeRequestItem>,
    /// My GitLab username.
    pub me: String,
    /// My GitLab account: name and avatar for the sidebar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub me_user: Option<UserRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrFile {
    pub old_path: String,
    pub new_path: String,
    pub new_file: bool,
    pub renamed_file: bool,
    pub deleted_file: bool,
    /// Unified diff of the file; empty when `tooLarge` or `collapsed`.
    pub diff: String,
    pub additions: u32,
    pub deletions: u32,
    /// Too big to show here: the UI links to GitLab instead.
    pub too_large: bool,
    pub collapsed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrNote {
    #[ts(type = "number")]
    pub id: u64,
    pub author: UserRef,
    pub body: String,
    /// ISO 8601.
    pub created_at: String,
    pub system: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrDiscussion {
    pub id: String,
    pub resolvable: bool,
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub line: Option<u32>,
    pub notes: Vec<MrNote>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrDetail {
    pub mr: MergeRequestItem,
    pub description: String,
    pub files: Vec<MrFile>,
    /// More files than the app shows (200).
    pub files_truncated: bool,
    /// Discussions without system notes, oldest first.
    pub discussions: Vec<MrDiscussion>,
    /// Commits of the MR, newest first.
    #[serde(default)]
    pub commits: Vec<MrCommit>,
}

/// One commit of a merge request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MrCommit {
    pub id: String,
    pub short_id: String,
    pub title: String,
    pub author_name: String,
    /// ISO time the commit was authored.
    pub authored_at: String,
    pub url: String,
}

/// One of my MRs with the LinearB threads still open on it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LinearbMr {
    pub mr: MergeRequestItem,
    pub threads: Vec<ReviewThread>,
    /// Set when this MR's discussions could not be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LinearbData {
    /// Only MRs with open threads (or an error), newest update first.
    pub items: Vec<LinearbMr>,
    /// The bot username the threads were filtered by.
    pub bot: String,
}

// ---------------------------------------------------------------------------
// Deploy
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeployBranch {
    pub name: String,
    /// Head commit, when the branch exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sha: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub short_sha: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<String>,
    /// ISO 8601.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub committed_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub missing: Option<bool>,
}

/// How many commits a branch has beyond the latest tag's commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BranchAhead {
    pub branch: String,
    pub commits: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum JobAction {
    Play,
    Retry,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeployJob {
    #[ts(type = "number")]
    pub id: u64,
    pub name: String,
    pub status: PipelineStatus,
    pub raw_status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub url: Option<String>,
    pub allow_failure: bool,
    /// ISO 8601.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub finished_at: Option<String>,
    /// What the user can do now: start a manual job, or run a failed/cancelled one again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub action: Option<JobAction>,
}

/// One stage of a tag pipeline, with the latest attempt of each of its jobs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeployStage {
    pub name: String,
    pub status: PipelineStatus,
    pub jobs: Vec<DeployJob>,
}

/// One deployable component: its latest version tag and the branches a new tag can be made from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeployComponent {
    pub name: String,
    pub project: String,
    pub tag_prefix: String,
    /// GitLab group: every path segment of `project` but the last.
    pub group: String,
    pub icon: String,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub latest_tag: Option<String>,
    /// `[major, minor, patch]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub latest_version: Option<Version>,
    /// ISO 8601 of the latest tag's commit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub latest_at: Option<String>,
    /// Pipeline run for the latest tag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pipeline: Option<PipelineRef>,
    /// Stages of that pipeline in run order; missing when jobs could not be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub stages: Option<Vec<DeployStage>>,
    pub branches: Vec<DeployBranch>,
    /// Commits each allowed branch has beyond the latest tag.
    #[serde(default)]
    pub ahead: Vec<BranchAhead>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeployData {
    pub components: Vec<DeployComponent>,
}

/// The next tag of one component, worked out from GitLab right before asking the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagPlan {
    pub component: String,
    pub project: String,
    pub tag_prefix: String,
    pub branch: String,
    pub sha: String,
    pub short_sha: String,
    pub commit_title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub previous_tag: Option<String>,
    pub tag_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkippedComponent {
    pub component: String,
    /// Why no tag is planned, in Vietnamese.
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BatchTagPlan {
    pub branch: String,
    pub bump: Bump,
    pub items: Vec<TagPlan>,
    pub skipped: Vec<SkippedComponent>,
}

/// What happened to one component of a batch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagResult {
    pub component: String,
    pub tag_name: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<UiError>,
}

/// Progress of the pipeline of a tag tg-dock just created (event `deploy://watch`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagWatch {
    pub component: String,
    pub project: String,
    pub tag: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pipeline: Option<PipelineRef>,
    /// The pipeline finished (or waits for a manual job).
    pub done: bool,
    /// The watch time (2 hours) passed without it finishing.
    pub timed_out: bool,
}

/// What a plan command returns: the plan and the id to run it with (valid 5 minutes).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Planned<T> {
    pub plan_id: String,
    pub plan: T,
}

/// A job action checked against GitLab right before asking the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JobPlan {
    pub component: String,
    pub project: String,
    pub tag: String,
    #[ts(type = "number")]
    pub job_id: u64,
    pub job_name: String,
    pub stage: String,
    pub action: JobAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub short_sha: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commit_title: Option<String>,
    /// Running a job of a chosen (usually older) tag again: always asks before it starts.
    #[serde(default)]
    pub redeploy: bool,
}

/// What a deploy job last put on its environment: the newest successful run of that job on a
/// version tag of the component, and a run going on now on another tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EnvDeploy {
    /// Job name ("deploy-dev").
    pub job: String,
    pub stage: String,
    /// The tag that succeeded last; missing when only a run in progress was found.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tag: Option<String>,
    /// ISO 8601: when that run finished.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub finished_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub url: Option<String>,
    /// A newer run of the job, still pending or running, and its tag.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub deploying: Option<String>,
}

/// A version tag of a component, for "Redeploy an older tag".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VersionTag {
    pub tag: String,
    /// Commit the tag points at.
    pub sha: String,
    /// Branch the tag was made from, when its message says so ("Deploy x from develop", as
    /// TG Dock writes it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub branch: Option<String>,
    /// ISO 8601 of the tag's commit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub at: Option<String>,
}

// ---------------------------------------------------------------------------
// Review LinearB: AI fix runs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RunStatus {
    /// Reading the MR and comments, creating the worktree.
    Preparing,
    Coding,
    /// The diff waits for the user; nothing has left the machine.
    AwaitingApproval,
    Pushing,
    /// Stopped by the user or by quitting the app; the worktree and changes are kept.
    Paused,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RunLogLine {
    /// ISO 8601.
    pub at: String,
    pub message: String,
}

/// One AI fix of one or more review threads of an MR (event `runs://update` carries the list).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReviewRun {
    pub id: String,
    pub status: RunStatus,
    pub agent: crate::config::AgentKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub model: Option<String>,
    #[ts(type = "number")]
    pub project_id: u64,
    #[ts(type = "number")]
    pub mr_iid: u64,
    pub discussion_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mr_reference: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mr_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mr_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source_branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub target_branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub jira_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub worktree_path: Option<String>,
    pub log: Vec<RunLogLine>,
    /// Unified diff of the agent's changes, shown for approval.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub diff: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub diff_stat: Option<String>,
    /// The agent's final answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commit_sha: Option<String>,
    #[serde(default)]
    pub resolved_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
    /// ISO 8601.
    pub created_at: String,
}
