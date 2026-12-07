use chrono::{Local, NaiveDate, TimeZone};
use tg_dock_core::dates::*;
use tg_dock_core::fte::*;
use tg_dock_core::models::WeekdayId;

fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

#[test]
fn each_day_is_inclusive_and_capped() {
    assert_eq!(
        each_day(d("2026-12-05"), d("2026-12-07"), MAX_DAYS),
        vec![d("2026-12-05"), d("2026-12-06"), d("2026-12-07")]
    );
    assert_eq!(
        each_day(d("2026-12-07"), d("2026-12-07"), MAX_DAYS).len(),
        1
    );
    assert!(each_day(d("2026-12-07"), d("2026-12-01"), MAX_DAYS).is_empty());
    assert_eq!(
        each_day(d("2026-01-01"), d("2027-12-31"), MAX_DAYS).len(),
        366
    );
    assert_eq!(each_day(d("2026-01-01"), d("2026-01-31"), 3).len(), 3);
    assert!(each_day(d("2026-01-01"), d("2026-01-31"), 0).is_empty());
}

#[test]
fn each_day_stops_at_the_calendar_end() {
    assert_eq!(each_day(NaiveDate::MAX, NaiveDate::MAX, MAX_DAYS).len(), 1);
}

#[test]
fn weekdays() {
    assert_eq!(weekday_id(d("2026-12-07")), WeekdayId::Mon);
    assert_eq!(weekday_id(d("2026-12-13")), WeekdayId::Sun);
    assert_eq!(iso_weekday(d("2026-12-07")), 1);
    assert_eq!(iso_weekday(d("2026-12-13")), 7);
}

#[test]
fn local_date_uses_machine_calendar() {
    let at = Local.with_ymd_and_hms(2026, 12, 7, 23, 59, 0).unwrap();
    assert_eq!(local_date(&at), d("2026-12-07"));
}

#[test]
fn fte() {
    assert_eq!(day_fte(&[]), 0.0);
    assert_eq!(day_fte(&[true, false, true, true]), 0.75);
    assert_eq!(sprint_fte(&[]), None);
    assert_eq!(sprint_fte(&[1.0, 0.5, 0.0]), Some(0.5));
    assert!(
        FTE_FORMULA_DESCRIPTION.starts_with("FTE ngày = số task đạt ÷ số task có log trong ngày.")
    );
}
