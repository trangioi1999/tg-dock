//! Background notifications and the tray summary, as pure functions.
//!
//! `Notifier` remembers what the last load showed (MRs waiting for my review, open LinearB
//! threads, run statuses) and turns the next load into notices. The first load only sets the
//! baseline: nothing is announced right after the app opens.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;

use crate::board::BoardState;
use crate::config::NotifyConfig;
use crate::models::{
    LinearbData, MergeRequestItem, MergeRequestLists, PipelineStatus, ReviewRun, RunStatus,
    StatusCategory, TagWatch, UserRef,
};

/// Where a click on a notice or a tray entry leads (payload of `app://navigate`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NavTarget {
    pub screen: String,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, String>,
}

impl NavTarget {
    pub fn screen(screen: &str) -> Self {
        NavTarget {
            screen: screen.to_string(),
            params: BTreeMap::new(),
        }
    }

    pub fn focus(screen: &str, id: impl Into<String>) -> Self {
        let mut t = NavTarget::screen(screen);
        t.params.insert("focus".into(), id.into());
        t
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    pub body: String,
    pub target: NavTarget,
}

/// At most this many notices per load; more are folded into one.
const MAX_NOTICES: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
struct MrSeen {
    iid: u64,
    project_id: u64,
    title: String,
}

/// What the last load showed of an MR I opened or am assigned to.
#[derive(Debug, Clone, PartialEq, Eq)]
struct MineSeen {
    approvers: BTreeSet<String>,
    comments: BTreeSet<u64>,
    notes_count: u32,
}

#[derive(Debug, Default)]
pub struct Notifier {
    /// MRs waiting for my review, by "projectId:iid".
    review: Option<BTreeMap<String, MrSeen>>,
    /// MRs someone else opened and assigned to me.
    assigned: Option<BTreeSet<String>>,
    /// MRs I opened or am assigned to: who approved, which comments by others.
    mine: Option<BTreeMap<String, MineSeen>>,
    /// Open LinearB thread ids.
    linearb: Option<BTreeSet<String>>,
    /// Run statuses by run id.
    runs: Option<BTreeMap<String, RunStatus>>,
}

fn key(project_id: u64, iid: u64) -> String {
    format!("{project_id}:{iid}")
}

fn files_changed(stat: Option<&str>) -> Option<u32> {
    let last = stat?.trim().lines().last()?;
    last.split_whitespace().next()?.parse().ok()
}

fn names(users: &[&UserRef]) -> String {
    let mut seen: Vec<&str> = Vec::new();
    for u in users {
        let n = if u.name.is_empty() {
            u.username.as_str()
        } else {
            u.name.as_str()
        };
        if !seen.contains(&n) {
            seen.push(n);
        }
    }
    seen.join(", ")
}

impl Notifier {
    /// A new MR list: MRs that started waiting for my review, MRs newly assigned to me, and
    /// approvals or comments by others on my MRs. `bot` (LinearB) comments have their own notice.
    pub fn on_mr(
        &mut self,
        lists: &MergeRequestLists,
        cfg: &NotifyConfig,
        bot: &str,
    ) -> Vec<Notice> {
        let mut out = self.on_review(lists, cfg);
        out.extend(self.on_assigned(lists, cfg));
        out.extend(self.on_mine(lists, cfg, bot));
        out
    }

    /// MRs someone else opened and assigned to me (an MR I also review is announced as a review).
    fn on_assigned(&mut self, lists: &MergeRequestLists, cfg: &NotifyConfig) -> Vec<Notice> {
        let theirs: Vec<&MergeRequestItem> = lists
            .assigned
            .iter()
            .filter(|m| m.author.as_ref().is_some_and(|a| a.username != lists.me))
            .collect();
        let next: BTreeSet<String> = theirs.iter().map(|m| key(m.project_id, m.iid)).collect();
        let prev = self.assigned.replace(next);
        let Some(prev) = prev else { return Vec::new() };
        if !cfg.mr_review_new {
            return Vec::new();
        }
        let fresh: Vec<&&MergeRequestItem> = theirs
            .iter()
            .filter(|m| !prev.contains(&key(m.project_id, m.iid)))
            .collect();
        match fresh.as_slice() {
            [] => Vec::new(),
            [one] => vec![Notice {
                title: format!("MR mới giao cho bạn · !{}", one.iid),
                body: match &one.author {
                    Some(a) => format!("{}: {}", names(&[a]), one.title),
                    None => one.title.clone(),
                },
                target: NavTarget::focus("mr", key(one.project_id, one.iid)),
            }],
            many => vec![Notice {
                title: format!("{} MR mới giao cho bạn", many.len()),
                body: many
                    .iter()
                    .map(|m| format!("!{} {}", m.iid, m.title))
                    .collect::<Vec<_>>()
                    .join("\n"),
                target: NavTarget::screen("mr"),
            }],
        }
    }

    /// Someone approved, or commented on, an MR I opened or am assigned to.
    fn on_mine(&mut self, lists: &MergeRequestLists, cfg: &NotifyConfig, bot: &str) -> Vec<Notice> {
        let me = lists.me.as_str();
        let mrs: Vec<&MergeRequestItem> = lists.assigned.iter().chain(&lists.created).collect();
        let next: BTreeMap<String, MineSeen> = mrs
            .iter()
            .map(|m| {
                (
                    key(m.project_id, m.iid),
                    MineSeen {
                        approvers: m
                            .approvals
                            .approved_by
                            .iter()
                            .map(|u| u.username.clone())
                            .collect(),
                        comments: m.recent_comments.iter().map(|c| c.id).collect(),
                        notes_count: m.user_notes_count,
                    },
                )
            })
            .collect();
        let prev = self.mine.replace(next);
        let Some(prev) = prev else { return Vec::new() };
        if !cfg.mr_activity {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut busy_mrs = BTreeSet::new();
        for m in &mrs {
            let k = key(m.project_id, m.iid);
            // An MR seen for the first time does not announce its history.
            let Some(before) = prev.get(&k) else { continue };
            let target = NavTarget::focus("mr", k.clone());
            let approvers: Vec<&UserRef> = m
                .approvals
                .approved_by
                .iter()
                .filter(|u| u.username != me && !before.approvers.contains(&u.username))
                .collect();
            if !approvers.is_empty() {
                busy_mrs.insert(k.clone());
                out.push(Notice {
                    title: format!("{} đã approve · !{}", names(&approvers), m.iid),
                    body: m.title.clone(),
                    target: target.clone(),
                });
            }
            // Ids not seen before, capped by how much GitLab's own count grew: a list that
            // failed to load last time must not replay old comments.
            let grew = m.user_notes_count.saturating_sub(before.notes_count) as usize;
            let comments: Vec<&UserRef> = m
                .recent_comments
                .iter()
                .filter(|c| !before.comments.contains(&c.id) && c.author.username != bot)
                .take(grew)
                .map(|c| &c.author)
                .collect();
            if !comments.is_empty() {
                busy_mrs.insert(k.clone());
                out.push(Notice {
                    title: format!("{} comment mới · !{}", comments.len(), m.iid),
                    body: format!("{}: {}", names(&comments), m.title),
                    target,
                });
            }
        }
        if out.len() > MAX_NOTICES {
            return vec![Notice {
                title: format!(
                    "Có approve và comment mới trên {} MR của bạn",
                    busy_mrs.len()
                ),
                body: "Bấm để xem.".into(),
                target: NavTarget::screen("mr"),
            }];
        }
        out
    }

    /// MRs that started waiting for my review.
    fn on_review(&mut self, lists: &MergeRequestLists, cfg: &NotifyConfig) -> Vec<Notice> {
        let next: BTreeMap<String, MrSeen> = lists
            .review
            .iter()
            .filter(|m| !m.approved_by_me)
            .map(|m| {
                (
                    key(m.project_id, m.iid),
                    MrSeen {
                        iid: m.iid,
                        project_id: m.project_id,
                        title: m.title.clone(),
                    },
                )
            })
            .collect();
        let prev = self.review.replace(next.clone());
        let Some(prev) = prev else { return Vec::new() };
        if !cfg.mr_review_new {
            return Vec::new();
        }
        let fresh: Vec<&MrSeen> = next
            .iter()
            .filter(|(k, _)| !prev.contains_key(*k))
            .map(|(_, v)| v)
            .collect();
        match fresh.as_slice() {
            [] => Vec::new(),
            [one] => vec![Notice {
                title: format!("MR mới cần bạn review · !{}", one.iid),
                body: one.title.clone(),
                target: NavTarget::focus("mr", key(one.project_id, one.iid)),
            }],
            many => vec![Notice {
                title: format!("{} MR mới cần bạn review", many.len()),
                body: many
                    .iter()
                    .map(|m| format!("!{} {}", m.iid, m.title))
                    .collect::<Vec<_>>()
                    .join("\n"),
                target: NavTarget::screen("mr"),
            }],
        }
    }

    /// A new LinearB load: threads that were not open before, one notice per MR.
    pub fn on_linearb(&mut self, data: &LinearbData, cfg: &NotifyConfig) -> Vec<Notice> {
        let next: BTreeSet<String> = data
            .items
            .iter()
            .flat_map(|i| i.threads.iter().map(|t| t.id.clone()))
            .collect();
        let prev = self.linearb.replace(next);
        let Some(prev) = prev else { return Vec::new() };
        if !cfg.linearb_new {
            return Vec::new();
        }
        let mut out: Vec<Notice> = Vec::new();
        let mut total = 0;
        for item in &data.items {
            let fresh = item
                .threads
                .iter()
                .filter(|t| !prev.contains(&t.id))
                .count();
            if fresh == 0 {
                continue;
            }
            total += fresh;
            out.push(Notice {
                title: format!("{fresh} comment LinearB mới · !{}", item.mr.iid),
                body: item.mr.title.clone(),
                target: NavTarget::focus("review", key(item.mr.project_id, item.mr.iid)),
            });
        }
        if out.len() > MAX_NOTICES {
            let mrs = out.len();
            return vec![Notice {
                title: format!("{total} comment LinearB mới"),
                body: format!("Trên {mrs} MR của bạn."),
                target: NavTarget::screen("review"),
            }];
        }
        out
    }

    /// Runs changed: an agent finished (diff waits for approval) or failed.
    pub fn on_runs(&mut self, runs: &[ReviewRun], cfg: &NotifyConfig) -> Vec<Notice> {
        let next: BTreeMap<String, RunStatus> =
            runs.iter().map(|r| (r.id.clone(), r.status)).collect();
        let prev = self.runs.replace(next);
        let Some(prev) = prev else { return Vec::new() };
        if !cfg.agent_done {
            return Vec::new();
        }
        let mut out = Vec::new();
        for run in runs {
            if prev.get(&run.id) == Some(&run.status) {
                continue;
            }
            let n = run.discussion_ids.len();
            let target = NavTarget::focus("review", format!("run:{}", run.id));
            match run.status {
                RunStatus::AwaitingApproval => {
                    let files = files_changed(run.diff_stat.as_deref())
                        .map(|f| format!(" · {f} file đổi"))
                        .unwrap_or_default();
                    out.push(Notice {
                        title: format!("AI sửa xong · !{}", run.mr_iid),
                        body: format!("{n} comment LinearB{files}. Bấm để duyệt diff."),
                        target,
                    });
                }
                RunStatus::Failed => out.push(Notice {
                    title: format!("AI sửa lỗi · !{}", run.mr_iid),
                    body: run
                        .error
                        .clone()
                        .unwrap_or_else(|| "Agent dừng giữa chừng.".into()),
                    target,
                }),
                _ => {}
            }
        }
        out
    }
}

/// TG Dock started a job on its own: a retry after a failure, or a stage set to run by itself.
pub fn auto_notice(
    watch: &TagWatch,
    step: &crate::gitlab::auto::AutoStep,
    retry_limit: u32,
    cfg: &NotifyConfig,
) -> Option<Notice> {
    let title = match step.action {
        crate::models::JobAction::Retry if cfg.tag_pipeline_failed => format!(
            "{} lỗi ở {} · đã tự chạy lại ({}/{})",
            watch.tag, step.job_name, step.attempt, retry_limit
        ),
        crate::models::JobAction::Play if cfg.tag_pipeline_manual => {
            format!("Đã tự chạy {} cho {}", step.job_name, watch.tag)
        }
        _ => return None,
    };
    Some(Notice {
        title,
        body: format!("{} · {}", watch.component, watch.project),
        target: NavTarget::focus("deploy", watch.component.clone()),
    })
}

/// The watched pipeline (of a tag tg-dock created, or after a job it ran) settled: it failed,
/// finished, or stopped at a manual job that someone has to run. Each kind has its own toggle.
pub fn tag_notice(watch: &TagWatch, cfg: &NotifyConfig) -> Option<Notice> {
    if !watch.done {
        return None;
    }
    let pipeline = watch.pipeline.as_ref()?;
    let title = match pipeline.status {
        PipelineStatus::Failed if cfg.tag_pipeline_failed => format!("Pipeline {} lỗi", watch.tag),
        PipelineStatus::Success if cfg.tag_pipeline_success => {
            format!("Pipeline {} chạy xong", watch.tag)
        }
        PipelineStatus::Manual if cfg.tag_pipeline_manual => {
            format!("{} đang chờ bạn bấm chạy bước tiếp theo", watch.tag)
        }
        _ => return None,
    };
    Some(Notice {
        title,
        body: format!("{} · {}", watch.component, watch.project),
        target: NavTarget::focus("deploy", watch.component.clone()),
    })
}

// ---------------------------------------------------------------------------
// Background poll
// ---------------------------------------------------------------------------

/// What the poll loop should do on this tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PollTick {
    /// The clock jumped (the machine slept): refresh now.
    pub woke: bool,
    /// The poll interval has passed.
    pub due: bool,
}

/// `tick` is the loop period; a gap much longer than it means the machine was asleep.
pub fn poll_tick(
    last_tick: DateTime<Utc>,
    last_poll: DateTime<Utc>,
    now: DateTime<Utc>,
    tick: Duration,
    poll_minutes: u32,
) -> PollTick {
    let gap = (now - last_tick).to_std().unwrap_or_default();
    let since_poll = (now - last_poll).to_std().unwrap_or_default();
    PollTick {
        woke: gap > tick * 4,
        due: since_poll >= Duration::from_secs(u64::from(poll_minutes.max(1)) * 60),
    }
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Default)]
pub struct TraySummary {
    /// Hours logged today and the daily target.
    pub today: Option<(f64, f64)>,
    pub overdue: Option<usize>,
    pub review_waiting: Option<usize>,
    pub linearb: Option<usize>,
    /// Runs waiting for approval: (run id, MR iid, comments).
    pub awaiting: Vec<(String, u64, usize)>,
    /// Oldest update among MR and LinearB, ISO 8601.
    pub synced_at: Option<String>,
}

pub fn tray_summary(board: &BoardState, runs: &[ReviewRun], today: NaiveDate) -> TraySummary {
    let sprint = board.sprint.data.as_ref().and_then(|s| s.as_ref());
    let overdue = board.jira.data.as_ref().map(|j| {
        j.mine
            .iter()
            .filter_map(|k| j.issues.get(k))
            .filter(|t| t.status_category != StatusCategory::Done)
            .filter(|t| t.due_date.is_some_and(|d| d < today))
            .count()
    });
    let mut synced: Vec<&String> = [&board.mr.updated_at, &board.linearb.updated_at]
        .into_iter()
        .flatten()
        .collect();
    synced.sort();
    TraySummary {
        today: sprint.map(|s| (s.totals.today_hours, s.hours_per_day)),
        overdue,
        review_waiting: board
            .mr
            .data
            .as_ref()
            .map(|m| m.review.iter().filter(|x| !x.approved_by_me).count()),
        linearb: board
            .linearb
            .data
            .as_ref()
            .map(|l| l.items.iter().map(|i| i.threads.len()).sum()),
        awaiting: runs
            .iter()
            .filter(|r| r.status == RunStatus::AwaitingApproval)
            .map(|r| (r.id.clone(), r.mr_iid, r.discussion_ids.len()))
            .collect(),
        synced_at: synced.first().map(|s| s.to_string()),
    }
}

/// One line of the tray menu. `id` is `None` for information lines (shown disabled).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayEntry {
    pub id: Option<String>,
    pub label: String,
}

fn hours(h: f64) -> String {
    let s = format!("{:.1}", h);
    s.trim_end_matches(".0").replace('.', ",")
}

/// The status part of the tray menu (actions like Open / Refresh / Quit are added by the app).
/// Entry ids: `nav:<screen>` or `nav:<screen>:<focus>`.
pub fn tray_entries(s: &TraySummary) -> Vec<TrayEntry> {
    let mut out = Vec::new();
    for (id, iid, n) in &s.awaiting {
        out.push(TrayEntry {
            id: Some(format!("nav:review:run:{id}")),
            label: format!("Diff chờ duyệt !{iid} · {n} comment"),
        });
    }
    if let Some(n) = s.review_waiting {
        out.push(TrayEntry {
            id: Some("nav:mr".into()),
            label: format!("MR cần bạn review ({n})"),
        });
    }
    if let Some(n) = s.linearb {
        out.push(TrayEntry {
            id: Some("nav:review".into()),
            label: format!("LinearB: {n} comment"),
        });
    }
    if let Some((done, target)) = s.today {
        out.push(TrayEntry {
            id: Some("nav:sprint".into()),
            label: format!("Hôm nay: {}h / {}h", hours(done), hours(target)),
        });
    }
    if let Some(n) = s.overdue.filter(|n| *n > 0) {
        out.push(TrayEntry {
            id: Some("nav:tasks".into()),
            label: format!("Quá hạn: {n} task"),
        });
    }
    out
}

/// Tooltip: "TG Dock · 1 diff chờ duyệt · 3 MR cần review · 7 comment LinearB".
pub fn tray_tooltip(s: &TraySummary) -> String {
    let mut parts = vec!["TG Dock".to_string()];
    if !s.awaiting.is_empty() {
        parts.push(format!("{} diff chờ duyệt", s.awaiting.len()));
    }
    if let Some(n) = s.review_waiting.filter(|n| *n > 0) {
        parts.push(format!("{n} MR cần review"));
    }
    if let Some(n) = s.linearb.filter(|n| *n > 0) {
        parts.push(format!("{n} comment LinearB"));
    }
    parts.join(" · ")
}

/// "đồng bộ 2 phút trước" for the tray header.
pub fn synced_label(synced_at: Option<&str>, now: DateTime<Utc>) -> String {
    let Some(at) = synced_at.and_then(|s| DateTime::parse_from_rfc3339(s).ok()) else {
        return "chưa đồng bộ".into();
    };
    let minutes = (now - at.with_timezone(&Utc)).num_minutes().max(0);
    match minutes {
        0 => "đồng bộ vừa xong".into(),
        m if m < 60 => format!("đồng bộ {m} phút trước"),
        m if m < 24 * 60 => format!("đồng bộ {} giờ trước", m / 60),
        m => format!("đồng bộ {} ngày trước", m / (24 * 60)),
    }
}
