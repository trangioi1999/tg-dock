//! FTE formula (agreed with the user). Translated from `task-pilot/src/core/fte.ts`.
//!
//! - FTE of a day = tasks that count ÷ tasks I logged time on that day.
//! - A task counts when it is in the sprint (sub-tasks through their parent) AND I pushed code
//!   mentioning its Jira key on that same day.
//! - A work day with no time logged has FTE 0.
//! - Sprint FTE = average of the daily FTE over the work days that have passed.

/// Shown on the sprint FTE figures so the user knows how the number is computed.
pub const FTE_FORMULA_DESCRIPTION: &str =
    "Day FTE = tasks met ÷ tasks logged that day. A task is met when it is in the sprint and code mentioning its Jira key was pushed the same day. A work day with no logs counts as 0.";

/// FTE of one day, given whether each logged task counts.
pub fn day_fte(counted: &[bool]) -> f64 {
    if counted.is_empty() {
        return 0.0;
    }
    counted.iter().filter(|c| **c).count() as f64 / counted.len() as f64
}

/// Average of daily values; `None` when there is no day yet.
pub fn sprint_fte(daily: &[f64]) -> Option<f64> {
    if daily.is_empty() {
        return None;
    }
    Some(daily.iter().sum::<f64>() / daily.len() as f64)
}
