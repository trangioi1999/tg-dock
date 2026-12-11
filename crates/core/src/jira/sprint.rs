//! The sprint view: hours I logged per day of the active sprint, and the FTE per day.
//! Translated from `task-pilot/src/sources/jira/sprintReport.ts`.
//!
//! Generic over the time zone so tests are deterministic; the app passes `chrono::Local`.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Duration, NaiveDate, TimeZone};
use futures::future::BoxFuture;
use futures::StreamExt;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::dates::{each_day, iso_weekday, weekday_id, MAX_DAYS};
use crate::fte::{day_fte, sprint_fte, FTE_FORMULA_DESCRIPTION};
use crate::http::{Log, RequestError};
use crate::models::{
    DayTask, PushInfo, SprintDay, SprintDayStatus, SprintInfo, SprintReport, SprintTotals,
    WeekdayId, WorklogEntry,
};
use crate::text::mentions_key;

use super::adf::adf_to_text;
use super::burndown::{map_burndown, map_sprint_issues, points_field, BURNDOWN_FIELDS};
use super::mapper::{issue_url, parse_jira_time, s, to_iso_date};
use super::JiraClient;

const WORKLOG_CONCURRENCY: usize = 8;
const MAX_WORKLOG_ISSUES: usize = 200;
const MAX_SPRINT_ISSUES: usize = 1000;

/// Worklogs of one issue (raw Jira JSON).
#[derive(Debug, Clone)]
pub struct IssueWorklogs {
    pub issue_key: String,
    pub issue_title: String,
    pub parent_key: Option<String>,
    pub worklogs: Vec<Value>,
}

pub struct SprintReportInput<'a, Tz: TimeZone> {
    /// Raw sprint (`id`, `name`, `startDate`, `endDate`, `goal`).
    pub sprint: &'a Value,
    pub board_id: u64,
    pub issues: &'a [IssueWorklogs],
    /// Keys of issues in the sprint. Sub-tasks also count through their parent.
    pub sprint_keys: &'a HashSet<String>,
    /// My pushes, or `None` when GitLab is not available (FTE is then not computed).
    pub pushes: Option<&'a [PushInfo]>,
    pub fte_note: Option<String>,
    /// Raw `myself`.
    pub me: &'a Value,
    pub hours_per_day: f64,
    pub work_days: &'a [WeekdayId],
    pub now: DateTime<Tz>,
    pub base_url: &'a str,
}

fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

/// Same person? Cloud identifies users by accountId, Server by name/key.
pub fn is_same_user(a: Option<&Value>, b: &Value) -> bool {
    let Some(a) = a.filter(|a| a.is_object()) else {
        return false;
    };
    let field = |v: &Value, k: &str| {
        v.get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    if let (Some(x), Some(y)) = (field(a, "accountId"), field(b, "accountId")) {
        return x == y;
    }
    let same = |k: &str| field(a, k).is_some_and(|x| Some(x) == field(b, k));
    same("key") || same("name")
}

/// The calendar date a worklog belongs to, as Jira reported it (in the user's Jira time zone).
pub fn worklog_date(started: Option<&str>) -> Option<NaiveDate> {
    let s = started?;
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
}

/// Local date of a sprint boundary timestamp.
pub fn sprint_date<Tz: TimeZone>(value: Option<&str>, tz: &Tz) -> Option<NaiveDate> {
    let t = parse_jira_time(value?)?;
    Some(t.with_timezone(tz).date_naive())
}

fn local_date_of<Tz: TimeZone>(iso: &str, tz: &Tz) -> Option<NaiveDate> {
    parse_jira_time(iso).map(|t| t.with_timezone(tz).date_naive())
}

struct Entry {
    entry: WorklogEntry,
    parent_key: Option<String>,
}

pub fn build_sprint_report<Tz: TimeZone>(input: SprintReportInput<'_, Tz>) -> SprintReport {
    let tz = input.now.timezone();
    let today = input.now.date_naive();
    let start = sprint_date(s(input.sprint, &["startDate"]), &tz).unwrap_or(today);
    let end = sprint_date(s(input.sprint, &["endDate"]), &tz).unwrap_or(start);
    let hpd = input.hours_per_day;
    let work_days: HashSet<WeekdayId> = input.work_days.iter().copied().collect();
    let fte_available = input.pushes.is_some();

    // My worklogs grouped by date.
    let mut by_date: BTreeMap<NaiveDate, Vec<Entry>> = BTreeMap::new();
    for issue in input.issues {
        for log in &issue.worklogs {
            if !is_same_user(log.get("author"), input.me) {
                continue;
            }
            let Some(date) = worklog_date(s(log, &["started"])) else {
                continue;
            };
            if date < start || date > end {
                continue;
            }
            let comment: String = adf_to_text(log.get("comment").unwrap_or(&Value::Null))
                .chars()
                .take(300)
                .collect();
            by_date.entry(date).or_default().push(Entry {
                entry: WorklogEntry {
                    issue_key: issue.issue_key.clone(),
                    issue_title: issue.issue_title.clone(),
                    hours: log
                        .get("timeSpentSeconds")
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0)
                        / 3600.0,
                    comment: (!comment.is_empty()).then_some(comment),
                    started_at: to_iso_date(s(log, &["started"])),
                    url: issue_url(input.base_url, &issue.issue_key),
                },
                parent_key: issue.parent_key.clone(),
            });
        }
    }

    let mut pushes_by_date: HashMap<NaiveDate, Vec<&PushInfo>> = HashMap::new();
    for push in input.pushes.unwrap_or(&[]) {
        if let Some(d) = local_date_of(&push.at, &tz) {
            pushes_by_date.entry(d).or_default().push(push);
        }
    }
    let in_sprint = |key: &str, parent: Option<&str>| {
        input.sprint_keys.contains(key) || parent.is_some_and(|p| input.sprint_keys.contains(p))
    };

    let shown: Vec<NaiveDate> = each_day(start, end, MAX_DAYS)
        .into_iter()
        .filter(|d| work_days.contains(&weekday_id(*d)) || by_date.contains_key(d))
        .collect();
    let days: Vec<SprintDay> = shown
        .into_iter()
        .map(|date| {
            let mut entries = by_date.remove(&date).unwrap_or_default();
            entries.sort_by(|a, b| a.entry.started_at.cmp(&b.entry.started_at));
            let hours: f64 = entries.iter().map(|e| e.entry.hours).sum();
            let is_work_day = work_days.contains(&weekday_id(date));
            let is_today = date == today;
            let is_future = date > today;

            // One row per task logged that day, in first-log order.
            let mut tasks: Vec<DayTask> = Vec::new();
            for e in &entries {
                if let Some(known) = tasks.iter_mut().find(|t| t.issue_key == e.entry.issue_key) {
                    known.hours += e.entry.hours;
                    continue;
                }
                let mut branches: Vec<String> = Vec::new();
                for p in pushes_by_date.get(&date).map(Vec::as_slice).unwrap_or(&[]) {
                    if (mentions_key(Some(&p.branch), &e.entry.issue_key)
                        || mentions_key(p.commit_title.as_deref(), &e.entry.issue_key))
                        && !branches.contains(&p.branch)
                    {
                        branches.push(p.branch.clone());
                    }
                }
                let sprint_task = in_sprint(&e.entry.issue_key, e.parent_key.as_deref());
                tasks.push(DayTask {
                    issue_key: e.entry.issue_key.clone(),
                    issue_title: e.entry.issue_title.clone(),
                    hours: e.entry.hours,
                    in_sprint: sprint_task,
                    pushed: !branches.is_empty(),
                    counted: sprint_task && !branches.is_empty(),
                    branches,
                    url: e.entry.url.clone(),
                });
            }
            for t in &mut tasks {
                t.hours = round2(t.hours);
            }

            let status = if is_future {
                SprintDayStatus::Future
            } else if is_today {
                SprintDayStatus::Today
            } else if !is_work_day {
                SprintDayStatus::Off
            } else if hours >= hpd - 1e-9 {
                SprintDayStatus::Full
            } else {
                SprintDayStatus::Short
            };
            let counted: Vec<bool> = tasks.iter().map(|t| t.counted).collect();
            SprintDay {
                date,
                weekday: iso_weekday(date),
                is_work_day,
                is_today,
                is_future,
                hours: round2(hours),
                fte: if is_future || !fte_available {
                    None
                } else {
                    Some(round2(day_fte(&counted)))
                },
                status,
                short_by: if status == SprintDayStatus::Short {
                    round2(hpd - hours)
                } else {
                    0.0
                },
                entries: entries
                    .into_iter()
                    .map(|e| WorklogEntry {
                        hours: round2(e.entry.hours),
                        ..e.entry
                    })
                    .collect(),
                tasks,
            }
        })
        .collect();

    let past: Vec<&SprintDay> = days.iter().filter(|d| d.date < today).collect();
    let past_work: Vec<&&SprintDay> = past.iter().filter(|d| d.is_work_day).collect();
    let total_work = days.iter().filter(|d| d.is_work_day).count() as u32;
    let short: Vec<&SprintDay> = days
        .iter()
        .filter(|d| d.status == SprintDayStatus::Short)
        .collect();
    let past_hours: f64 = past.iter().map(|d| d.hours).sum();
    let today_day = days.iter().find(|d| d.is_today);
    let fte_to_date = if fte_available {
        sprint_fte(
            &past_work
                .iter()
                .map(|d| d.fte.unwrap_or(0.0))
                .collect::<Vec<_>>(),
        )
    } else {
        None
    };

    let totals = SprintTotals {
        logged_hours: round2(past_hours + today_day.map(|d| d.hours).unwrap_or(0.0)),
        today_hours: today_day.map(|d| d.hours).unwrap_or(0.0),
        past_work_days: past_work.len() as u32,
        remaining_work_days: days
            .iter()
            .filter(|d| d.is_work_day && d.date > today)
            .count() as u32,
        total_work_days: total_work,
        expected_hours_to_date: round2(past_work.len() as f64 * hpd),
        expected_hours_sprint: round2(total_work as f64 * hpd),
        fte_to_date: fte_to_date.map(round2),
        fte_today: today_day.and_then(|d| d.fte),
        zero_fte_days: if fte_available {
            past_work.iter().filter(|d| d.fte == Some(0.0)).count() as u32
        } else {
            0
        },
        short_days: short.len() as u32,
        short_hours: round2(short.iter().map(|d| d.short_by).sum()),
    };

    SprintReport {
        sprint: SprintInfo {
            id: input.sprint.get("id").and_then(Value::as_u64).unwrap_or(0),
            name: s(input.sprint, &["name"]).unwrap_or("").to_string(),
            goal: s(input.sprint, &["goal"])
                .filter(|g| !g.is_empty())
                .map(str::to_string),
            start_date: start,
            end_date: end,
            board_id: input.board_id,
        },
        hours_per_day: hpd,
        days,
        totals,
        fte_formula: FTE_FORMULA_DESCRIPTION.to_string(),
        fte_available,
        fte_note: input.fte_note,
        burndown: Vec::new(),
        points_field: None,
        issues: Vec::new(),
    }
}

/// Loads my pushes after a date (exclusive); `None` when GitLab is not configured.
pub type LoadPushes<'a> =
    &'a (dyn Fn(NaiveDate) -> BoxFuture<'a, Result<Vec<PushInfo>, RequestError>> + Send + Sync);

pub struct SprintLoadOptions<'a, Tz: TimeZone> {
    pub board_id: u64,
    pub hours_per_day: f64,
    pub work_days: &'a [WeekdayId],
    pub load_pushes: Option<LoadPushes<'a>>,
    pub now: DateTime<Tz>,
    pub cancel: &'a CancellationToken,
    pub log: Option<&'a Log>,
}

/// Fetch everything the sprint view needs. `Ok(None)` when the board has no active sprint.
pub async fn load_sprint_report<Tz: TimeZone>(
    client: &JiraClient,
    options: SprintLoadOptions<'_, Tz>,
) -> Result<Option<SprintReport>, RequestError>
where
    Tz::Offset: Send + Sync,
{
    let cancel = options.cancel;
    // The story point field is a nice-to-have: without it the burndown counts issues and hours.
    let board_points = async {
        match client.board_configuration(options.board_id, cancel).await {
            Ok(cfg) => Ok(points_field(&cfg)),
            Err(e) if e.is_cancelled() => Err(e),
            Err(e) => {
                if let Some(log) = options.log {
                    log(&format!("Could not read the board's estimation field: {e}"));
                }
                Ok(None)
            }
        }
    };
    let (sprints, me, points) = futures::try_join!(
        client.active_sprints(options.board_id, cancel),
        client.myself(cancel),
        board_points
    )?;
    let Some(sprint) = sprints.into_iter().next() else {
        return Ok(None);
    };
    let tz = options.now.timezone();
    let today = options.now.date_naive();
    let start = sprint_date(s(&sprint, &["startDate"]), &tz).unwrap_or(today);
    let sprint_end = sprint_date(s(&sprint, &["endDate"]), &tz).unwrap_or(start);
    let until = sprint_end.min(today);

    let mut issues: Vec<IssueWorklogs> = Vec::new();
    let mut sprint_keys: HashSet<String> = HashSet::new();
    let mut fte_note: Option<String> = None;
    let mut burndown = Vec::new();
    let mut sprint_issues = Vec::new();
    let pushes: Option<Vec<PushInfo>>;

    if start <= until {
        let jql = format!(
            "worklogAuthor = currentUser() AND worklogDate >= \"{start}\" AND worklogDate <= \"{until}\""
        );
        let sprint_id = sprint.get("id").and_then(Value::as_u64).unwrap_or(0);
        let sprint_jql = format!("sprint = {sprint_id}");
        let mut fields: Vec<&str> = BURNDOWN_FIELDS.to_vec();
        if let Some((id, _)) = &points {
            fields.push(id);
        }
        let load_pushes = async {
            let Some(load) = options.load_pushes else {
                return Ok((
                    None,
                    Some("Cấu hình GitLab để tính FTE (cần lịch sử push code).".to_string()),
                ));
            };
            match load(start - Duration::days(1)).await {
                Ok(p) => Ok((Some(p), None)),
                Err(e) if e.is_cancelled() => Err(e),
                Err(e) => {
                    if let Some(log) = options.log {
                        log(&format!("Could not load GitLab pushes for FTE: {e}"));
                    }
                    Ok((
                        None,
                        Some(
                            "Không tải được lịch sử push từ GitLab nên chưa tính được FTE."
                                .to_string(),
                        ),
                    ))
                }
            }
        };
        let (found, in_sprint, (my_pushes, note)) = futures::try_join!(
            client.search_issues(&jql, MAX_WORKLOG_ISSUES, &["summary", "parent"], cancel),
            client.search_issues(&sprint_jql, MAX_SPRINT_ISSUES, &fields, cancel),
            load_pushes
        )?;
        burndown = map_burndown(
            &in_sprint,
            start,
            &me,
            &tz,
            client.base_url(),
            points.as_ref().map(|(id, _)| id.as_str()),
        );
        sprint_issues = map_sprint_issues(&in_sprint, &me, client.base_url());
        sprint_keys.extend(
            in_sprint
                .iter()
                .filter_map(|i| i.get("key").and_then(Value::as_str).map(str::to_string)),
        );
        pushes = my_pushes;
        fte_note = note;
        // Worklogs started from the day before the sprint (time-zone margin); filtered again later.
        let started_after = tz
            .from_local_datetime(&start.and_hms_opt(0, 0, 0).expect("midnight"))
            .earliest()
            .map(|t| t.timestamp_millis() - 24 * 3600 * 1000);
        issues = futures::stream::iter(found.into_iter().map(|issue| async move {
            let key = issue
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let worklogs = client.issue_worklogs(&key, started_after, cancel).await?;
            Ok::<_, RequestError>(IssueWorklogs {
                issue_title: s(&issue, &["fields", "summary"]).unwrap_or("").to_string(),
                parent_key: s(&issue, &["fields", "parent", "key"]).map(str::to_string),
                issue_key: key,
                worklogs,
            })
        }))
        .buffered(WORKLOG_CONCURRENCY)
        .collect::<Vec<_>>()
        .await
        .into_iter()
        .collect::<Result<_, _>>()?;
    } else {
        pushes = Some(Vec::new());
    }

    let mut report = build_sprint_report(SprintReportInput {
        sprint: &sprint,
        board_id: options.board_id,
        issues: &issues,
        sprint_keys: &sprint_keys,
        pushes: pushes.as_deref(),
        fte_note,
        me: &me,
        hours_per_day: options.hours_per_day,
        work_days: options.work_days,
        now: options.now,
        base_url: client.base_url(),
    });
    report.burndown = burndown;
    report.points_field = points.map(|(_, name)| name);
    report.issues = sprint_issues;
    Ok(Some(report))
}
