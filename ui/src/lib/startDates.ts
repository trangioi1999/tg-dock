// Start and end dates asked for when a task moves from To Do to In Progress, so Jira shows when
// the work runs.

import type { DateInput } from "../bindings/DateInput";
import type { IssueDates } from "../bindings/IssueDates";
import type { JiraTransition } from "../bindings/JiraTransition";
import type { TaskItem } from "../bindings/TaskItem";

/** A move that starts the work: from a To Do status to an In Progress one. */
export function startsWork(task: Pick<TaskItem, "statusCategory">, t: Pick<JiraTransition, "toCategory">): boolean {
  return task.statusCategory === "todo" && t.toCategory === "inprogress";
}

function parse(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function key(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** `from` plus `n` working days (Mon–Fri): Friday + 1 is Monday. */
export function addWorkDays(from: string, n: number): string {
  const d = parse(from);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return key(d);
}

/** The Friday of `from`'s week; on a weekend, the next one. */
export function endOfWeek(from: string): string {
  const d = parse(from);
  const wd = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (wd === 6 ? 6 : wd === 0 ? 5 : 5 - wd));
  return key(d);
}

/** Initial values for the dialog: what Jira holds, else today and the task's due date. */
export function initialDates(dates: IssueDates, task: Pick<TaskItem, "dueDate">, today: string): { start: string; end: string } {
  return {
    start: dates.start?.value ?? today,
    end: dates.end?.value ?? (dates.end?.id === "duedate" ? (task.dueDate ?? "") : ""),
  };
}

/** Why the range cannot be sent, or `null`. */
export function rangeError(start: string, end: string): string | null {
  return start && end && end < start ? "End date is before the start date" : null;
}

/**
 * The fields to write: only those that changed. An emptied field that held a date is cleared;
 * a field the issue does not have is never sent.
 */
export function datesToSend(dates: IssueDates, start: string, end: string): DateInput[] {
  const out: DateInput[] = [];
  for (const [field, value] of [
    [dates.start, start],
    [dates.end, end],
  ] as const) {
    if (!field) continue;
    const next = value.trim() || null;
    if (next !== (field.value ?? null)) out.push({ field: field.id, value: next });
  }
  return out;
}
