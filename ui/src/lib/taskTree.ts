// Rows of the Tasks list: Epic → US → sub-task (or a flat list), filtered by tab and search.

import type { JiraData } from "../bindings/JiraData";
import type { SprintReport } from "../bindings/SprintReport";
import type { TaskItem } from "../bindings/TaskItem";
import type { TaskTreeNode } from "../bindings/TaskTreeNode";
import { dueInfo } from "./due";

export type TaskTab = "mine" | "due" | "sprint";
export type TaskView = "tree" | "list";

export const NO_EPIC = "__no_epic__";

export interface Row {
  id: string;
  depth: number;
  task?: TaskItem;
  node?: TaskTreeNode;
  group?: { label: string; count: number };
  hasChildren: boolean;
  expanded: boolean;
  /** Ancestors ("PAY-400 › PAY-410"), in the flat list. */
  path?: string;
}

export interface RowOptions {
  tab: TaskTab;
  view: TaskView;
  query: string;
  collapsed: Record<string, boolean>;
  today: string;
}

function issue(data: JiraData, key: string): TaskItem | undefined {
  return data.issues[key];
}

/** Whether a task is due (overdue or today) and mine. */
export function isDueTask(data: JiraData, task: TaskItem, today: string): boolean {
  const due = dueInfo(task, today);
  return data.mine.includes(task.key) && (due?.state === "overdue" || due?.state === "today");
}

export function tabCounts(data: JiraData, today: string): Record<TaskTab, number> {
  const all = Object.values(data.issues).filter((t): t is TaskItem => !!t);
  return {
    mine: data.mine.length,
    due: all.filter((t) => isDueTask(data, t, today)).length,
    sprint: all.filter((t) => t.level !== "epic").length,
  };
}

export function buildRows(data: JiraData, opts: RowOptions): Row[] {
  const mine = new Set(data.mine);
  const q = opts.query.trim().toLowerCase();
  const matches = (task: TaskItem | undefined) => {
    if (!task) return false;
    if (q && !task.key.toLowerCase().includes(q) && !task.title.toLowerCase().includes(q)) return false;
    if (opts.tab === "mine") return mine.has(task.key);
    if (opts.tab === "due") return isDueTask(data, task, opts.today);
    return task.level !== "epic";
  };

  if (opts.view === "list") {
    const keys = opts.tab === "sprint" ? Object.keys(data.issues) : data.mine;
    return keys
      .map((k) => issue(data, k))
      .filter((t): t is TaskItem => matches(t))
      // Soonest due first, undated last; done tasks after open ones.
      .sort((a, b) => Number(a.statusCategory === "done") - Number(b.statusCategory === "done") || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.key.localeCompare(b.key))
      .map((task) => ({ id: task.key, depth: 0, task, hasChildren: false, expanded: false, path: pathOf(task, data) }));
  }

  const visible = new Map<string, boolean>();
  const isVisible = (node: TaskTreeNode): boolean => {
    const cached = visible.get(node.key);
    if (cached !== undefined) return cached;
    const result = node.children.map(isVisible).some(Boolean) || matches(issue(data, node.key));
    visible.set(node.key, result);
    return result;
  };
  const rows: Row[] = [];
  const walk = (nodes: TaskTreeNode[], depth: number) => {
    for (const node of nodes) {
      const task = issue(data, node.key);
      if (!task || !isVisible(node)) continue;
      const hasChildren = node.children.some(isVisible);
      const expanded = hasChildren && !opts.collapsed[node.key];
      rows.push({ id: node.key, depth, task, node, hasChildren, expanded });
      if (expanded) walk(node.children, depth + 1);
    }
  };
  const epics = data.tree.filter((n) => issue(data, n.key)?.level === "epic");
  const others = data.tree.filter((n) => issue(data, n.key)?.level !== "epic");
  walk(epics, 0);
  const visibleOthers = others.filter(isVisible);
  if (visibleOthers.length > 0) {
    if (epics.length === 0) {
      walk(visibleOthers, 0);
    } else {
      const expanded = !opts.collapsed[NO_EPIC];
      rows.push({ id: NO_EPIC, depth: 0, group: { label: "No epic", count: visibleOthers.length }, hasChildren: true, expanded });
      if (expanded) walk(visibleOthers, 1);
    }
  }
  return rows;
}

export function ancestorsOf(task: TaskItem, data: JiraData, max = 3): TaskItem[] {
  const out: TaskItem[] = [];
  const seen = new Set([task.key]);
  for (let p = task.parentKey ? issue(data, task.parentKey) : undefined; p && out.length < max && !seen.has(p.key); p = p.parentKey ? issue(data, p.parentKey) : undefined) {
    seen.add(p.key);
    out.unshift(p);
  }
  return out;
}

export function pathOf(task: TaskItem, data: JiraData): string | undefined {
  const keys = ancestorsOf(task, data).map((a) => a.key);
  return keys.length > 0 ? keys.join(" › ") : undefined;
}

export function findNode(nodes: TaskTreeNode[], key: string): TaskTreeNode | undefined {
  for (const n of nodes) {
    if (n.key === key) return n;
    const found = findNode(n.children, key);
    if (found) return found;
  }
  return undefined;
}

/** Keys of a node and all its descendants. */
export function descendantKeys(node: TaskTreeNode): string[] {
  return [node.key, ...node.children.flatMap(descendantKeys)];
}

/** Sub-tasks done / total under a node (falls back to direct children when there are no sub-tasks). */
export function progressOf(node: TaskTreeNode, issues: JiraData["issues"]): { done: number; total: number } {
  const subtasks: string[] = [];
  const walk = (n: TaskTreeNode) => {
    for (const child of n.children) {
      if (issues[child.key]?.level === "subtask") subtasks.push(child.key);
      walk(child);
    }
  };
  walk(node);
  const counted = subtasks.length > 0 ? subtasks : node.children.map((c) => c.key);
  return { done: counted.filter((k) => issues[k]?.statusCategory === "done").length, total: counted.length };
}

export const hoursOf = (seconds: number | undefined): number => Math.round(((seconds ?? 0) / 3600) * 100) / 100;

/** Logged / estimated hours for a row: its own, or Jira's own totals for a parent when set. */
export function timeOf(task: TaskItem): { spent: number; estimate: number } {
  return { spent: hoursOf(task.timeSpentSeconds), estimate: hoursOf(task.originalEstimateSeconds) };
}

/** Hours I logged on a task per day of the sprint (newest last), from the sprint report. */
export function myLogs(report: SprintReport | null | undefined, key: string): { date: string; weekday: number; hours: number }[] {
  if (!report) return [];
  return report.days
    .map((d) => ({ date: d.date, weekday: d.weekday, hours: d.entries.filter((e) => e.issueKey === key).reduce((n, e) => n + e.hours, 0) }))
    .filter((d) => d.hours > 0);
}

export function typeLabel(task: TaskItem): string {
  if (task.level === "epic") return "Epic";
  if (task.level === "subtask") return "Subtask";
  const t = (task.type ?? "").toLowerCase();
  if (t.includes("bug") || t.includes("lỗi")) return "Bug";
  if (t.includes("story")) return "US";
  return "Task";
}
