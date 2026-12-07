// Due-date status relative to today (local calendar days).

import type { TaskItem } from "../bindings/TaskItem";

export type DueState = "overdue" | "today" | "tomorrow" | "upcoming";

export interface DueInfo {
  state: DueState;
  /** Whole days from today to the due date (negative when overdue). */
  days: number;
}

function dayNumber(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function todayKey(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Undefined when there is no due date or the task is already done. */
export function dueInfo(task: Pick<TaskItem, "dueDate" | "statusCategory">, today: string): DueInfo | undefined {
  if (!task.dueDate || task.statusCategory === "done") return undefined;
  const days = dayNumber(task.dueDate) - dayNumber(today);
  const state: DueState = days < 0 ? "overdue" : days === 0 ? "today" : days === 1 ? "tomorrow" : "upcoming";
  return { state, days };
}

export function dueLabel(info: DueInfo, dueDate: string): string {
  switch (info.state) {
    case "overdue":
      return `${-info.days} ${-info.days === 1 ? "day" : "days"} overdue`;
    case "today":
      return "Due today";
    case "tomorrow":
      return "Due tomorrow";
    case "upcoming": {
      const [, m, d] = dueDate.split("-");
      return `Due ${d}/${m}`;
    }
  }
}

/** Counts used by the banner and the status bar. Only tasks that are mine count. */
export function dueCounts(tasks: Pick<TaskItem, "dueDate" | "statusCategory">[], today: string): { overdue: number; today: number } {
  let overdue = 0;
  let dueToday = 0;
  for (const task of tasks) {
    const info = dueInfo(task, today);
    if (info?.state === "overdue") overdue++;
    else if (info?.state === "today") dueToday++;
  }
  return { overdue, today: dueToday };
}
