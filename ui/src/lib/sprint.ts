// Numbers for the Sprint screen, derived from the sprint report.

import type { DayTask } from "../bindings/DayTask";
import type { SprintDay } from "../bindings/SprintDay";
import type { SprintReport } from "../bindings/SprintReport";

/** FTE below this is shown as a weak day. */
export const LOW_FTE = 0.6;

export type BarTone = "ok" | "low" | "today" | "future";

export function workDays(report: SprintReport): SprintDay[] {
  return report.days.filter((d) => d.isWorkDay);
}

/** 1-based number of today's work day (or of the last past one). */
export function dayNumber(report: SprintReport): number {
  const today = report.days.some((d) => d.isToday && d.isWorkDay) ? 1 : 0;
  return Math.min(report.totals.pastWorkDays + today, report.totals.totalWorkDays);
}

export function barTone(day: SprintDay): BarTone {
  if (day.isFuture) return "future";
  if (day.isToday) return "today";
  return day.fte !== null && day.fte < LOW_FTE ? "low" : "ok";
}

/** Past work day with the lowest FTE (the earliest on a tie). */
export function lowestFteDay(report: SprintReport): SprintDay | undefined {
  let low: SprintDay | undefined;
  for (const d of report.days) {
    if (!d.isWorkDay || d.isFuture || d.isToday || d.fte === null) continue;
    if (!low || d.fte < (low.fte ?? Infinity)) low = d;
  }
  return low;
}

/** Days shown in the table: work days up to today, plus days off where I logged time. */
export function tableDays(report: SprintReport): SprintDay[] {
  return report.days.filter((d) => !d.isFuture && (d.isWorkDay || d.hours > 0));
}

export function defaultDay(report: SprintReport): string | undefined {
  return (lowestFteDay(report) ?? report.days.find((d) => d.isToday) ?? [...report.days].reverse().find((d) => !d.isFuture))?.date;
}

/** Why a task counts (or does not) toward the day's FTE. */
export function taskReason(t: DayTask): string {
  if (t.counted) return t.branches.length ? `Met: in sprint, pushed ${t.branches.join(", ")}` : "Met: in sprint, pushed that day";
  if (!t.inSprint) return "Not met: not in the active sprint (nor its parent)";
  if (!t.pushed) return `Not met: no push that day with ${t.issueKey} in the branch name or commit message`;
  return "Not met";
}

export const countedOf = (day: SprintDay) => day.tasks.filter((t) => t.counted).length;
