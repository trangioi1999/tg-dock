//! Local calendar-date helpers. Translated from `task-pilot/src/core/dates.ts`.
//! Dates are `NaiveDate` in the machine's time zone (serialized as "YYYY-MM-DD").

use chrono::{DateTime, Datelike, Local, NaiveDate};

use crate::models::WeekdayId;

/// Upper bound on the number of days `each_day` returns (guards against bad data).
pub const MAX_DAYS: usize = 366;

/// Calendar date of an instant on this machine.
pub fn local_date(at: &DateTime<Local>) -> NaiveDate {
    at.date_naive()
}

/// 1 = Monday … 7 = Sunday.
pub fn iso_weekday(d: NaiveDate) -> u32 {
    d.weekday().number_from_monday()
}

pub fn weekday_id(d: NaiveDate) -> WeekdayId {
    WeekdayId::ALL[(iso_weekday(d) - 1) as usize]
}

/// Every date from `start` to `end`, inclusive, at most `max_days` of them.
/// Empty when `end < start`.
pub fn each_day(start: NaiveDate, end: NaiveDate, max_days: usize) -> Vec<NaiveDate> {
    let mut days = Vec::new();
    let mut day = Some(start);
    while let Some(d) = day {
        if d > end || days.len() >= max_days {
            break;
        }
        days.push(d);
        day = d.succ_opt();
    }
    days
}
