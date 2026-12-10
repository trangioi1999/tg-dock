// Sprint burndown: what is left at the end of each work day of the active sprint, against a
// straight line from the starting scope to zero on the last work day.

import type { BurndownIssue } from "../bindings/BurndownIssue";
import type { SprintReport } from "../bindings/SprintReport";

export type BurnUnit = "issues" | "points" | "hours";

export interface BurnPoint {
  /** YYYY-MM-DD, or the sprint start for the first point. */
  date: string;
  label: string;
  isToday: boolean;
  /** null for days that have not happened yet. */
  remaining: number | null;
  ideal: number;
  /** Done on this day (or on the days off just before it). */
  done: BurndownIssue[];
  /** Joined the sprint on this day (or on the days off just before it). */
  added: BurndownIssue[];
}

export interface Burndown {
  points: BurnPoint[];
  /** Scope at the start. */
  start: number;
  /** Scope now, with what was added. */
  scope: number;
  remaining: number;
  done: number;
  /** Remaining minus the ideal at the last point that happened: above 0 is behind. */
  gap: number;
  workDaysLeft: number;
  /** Issues counted, whatever the unit. */
  issues: number;
  /** Issues with a value in the unit (an estimate, or points). */
  estimated: number;
  /** Story points burned (done) and in scope, whatever the unit; null without points. */
  burned: { done: number; total: number } | null;
}

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const weight = (i: BurndownIssue, unit: BurnUnit) => (unit === "issues" ? 1 : unit === "points" ? (i.points ?? 0) : (i.estimateHours ?? 0));

/** Does any issue carry an estimate, so the hours view means something? */
export const hasEstimates = (issues: BurndownIssue[]) => issues.some((i) => (i.estimateHours ?? 0) > 0);

/** Does any issue carry story points? */
export const hasPoints = (report: SprintReport) => !!report.pointsField && report.burndown.some((i) => (i.points ?? 0) > 0);

export function burndown(report: SprintReport, opts: { mine: boolean; unit: BurnUnit }): Burndown {
  const issues = report.burndown.filter((i) => !opts.mine || i.mine);
  const w = (i: BurndownIssue) => weight(i, opts.unit);
  const sum = (list: BurndownIssue[]) => round(list.reduce((n, i) => n + w(i), 0));
  const work = report.days.filter((d) => d.isWorkDay);
  const startDate = report.sprint.startDate;
  const atStart = issues.filter((i) => !i.addedOn || i.addedOn <= startDate);
  const start = sum(atStart);
  const n = Math.max(1, work.length);

  const points: BurnPoint[] = [
    { date: startDate, label: "Start", isToday: false, remaining: start, ideal: start, done: [], added: [] },
  ];
  let prev = startDate;
  work.forEach((d, idx) => {
    const happened = !d.isFuture;
    const inScope = issues.filter((i) => !i.addedOn || i.addedOn <= d.date);
    const open = inScope.filter((i) => !i.doneOn || i.doneOn > d.date);
    // Work done on a weekend or before the first work day lands on the next work day.
    const between = (x?: string) => !!x && x > (idx === 0 ? "" : prev) && x <= d.date;
    points.push({
      date: d.date,
      label: `${WD[d.weekday - 1]} ${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`,
      isToday: d.isToday,
      remaining: happened ? sum(open) : null,
      ideal: round(start * (1 - (idx + 1) / n)),
      done: happened ? issues.filter((i) => between(i.doneOn)) : [],
      added: happened ? issues.filter((i) => i.addedOn !== undefined && i.addedOn > startDate && between(i.addedOn)) : [],
    });
    prev = d.date;
  });

  const last = [...points].reverse().find((p) => p.remaining !== null) ?? points[0];
  const remaining = last.remaining ?? start;
  return {
    points,
    start,
    scope: sum(issues),
    remaining,
    done: sum(issues.filter((i) => i.doneOn)),
    gap: round(remaining - last.ideal),
    workDaysLeft: work.filter((d) => d.isFuture || d.isToday).length,
    issues: issues.length,
    estimated: opts.unit === "issues" ? issues.length : issues.filter((i) => w(i) > 0).length,
    burned: hasPoints(report)
      ? {
          done: round(issues.filter((i) => i.doneOn).reduce((n, i) => n + (i.points ?? 0), 0)),
          total: round(issues.reduce((n, i) => n + (i.points ?? 0), 0)),
        }
      : null,
  };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Axis ticks from 0 to a round number at or above `max`, about four steps. */
export function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag);
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top; v += step) out.push(v);
  return out;
}
