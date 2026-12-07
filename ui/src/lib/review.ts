// Rules of the Review LinearB screen: MRs grouped by project, which threads a run covers, the run's
// steps, and the commit message proposed before pushing.

import type { LinearbData } from "../bindings/LinearbData";
import type { LinearbMr } from "../bindings/LinearbMr";
import type { RepoLink } from "../bindings/RepoLink";
import type { ReviewRun } from "../bindings/ReviewRun";
import type { ReviewThread } from "../bindings/ReviewThread";
import type { RunStatus } from "../bindings/RunStatus";
import { projectOf } from "./mr";

export interface ProjectGroup {
  project: string;
  items: LinearbMr[];
}

export function groupByProject(data: LinearbData): ProjectGroup[] {
  const out: ProjectGroup[] = [];
  for (const item of data.items) {
    const project = projectOf(item.mr);
    let g = out.find((x) => x.project === project);
    if (!g) out.push((g = { project, items: [] }));
    g.items.push(item);
  }
  return out;
}

export const mrKey = (m: { projectId: number; iid?: number; mrIid?: number }) => `${m.projectId}:${m.iid ?? m.mrIid}`;

export function hasRepo(repos: RepoLink[], project: string): boolean {
  return repos.some((r) => r.project.toLowerCase() === project.toLowerCase());
}

export const isFinished = (s: RunStatus) => s === "done" || s === "failed" || s === "cancelled";

/** The run still in progress on this MR, if any (one per MR). */
export function activeRunOf(runs: ReviewRun[], projectId: number, iid: number): ReviewRun | undefined {
  return runs.find((r) => r.projectId === projectId && r.mrIid === iid && !isFinished(r.status));
}

/** The latest run on this MR (active first, else the newest finished one). */
export function latestRunOf(runs: ReviewRun[], projectId: number, iid: number): ReviewRun | undefined {
  const mine = runs.filter((r) => r.projectId === projectId && r.mrIid === iid);
  return mine.find((r) => !isFinished(r.status)) ?? [...mine].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** Threads sorted by file then line (threads without a file last). */
export function sortThreads(threads: ReviewThread[]): ReviewThread[] {
  return [...threads].sort((a, b) => (a.path ?? "￿").localeCompare(b.path ?? "￿") || (a.line ?? 0) - (b.line ?? 0));
}

export type Step = "pick" | "fix" | "push";

/** Where the run is in "Pick comments — AI fixed — Review & push". */
export function stepOf(status: RunStatus): { step: Step; done: Step[] } {
  if (status === "preparing" || status === "coding" || status === "paused") return { step: "fix", done: ["pick"] };
  if (status === "awaiting_approval" || status === "pushing") return { step: "push", done: ["pick", "fix"] };
  if (status === "done") return { step: "push", done: ["pick", "fix", "push"] };
  return { step: "fix", done: ["pick"] };
}

export const STATUS_LABEL: Record<RunStatus, string> = {
  preparing: "Preparing",
  coding: "Agent is fixing",
  awaiting_approval: "Waiting for your review",
  pushing: "Pushing",
  paused: "Paused",
  done: "Pushed",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const STATUS_TONE: Record<RunStatus, "" | "accent" | "warn" | "ok" | "err"> = {
  preparing: "accent",
  coding: "accent",
  awaiting_approval: "warn",
  pushing: "accent",
  paused: "",
  done: "ok",
  failed: "err",
  cancelled: "",
};

/** Same default as the core: "fix: address 2 review comments on group/app!12 (PAY-1)". */
export function defaultMessage(run: Pick<ReviewRun, "discussionIds" | "mrReference" | "jiraKey">): string {
  const n = run.discussionIds.length;
  return `fix: address ${n > 1 ? `${n} review comments` : "review comment"} on ${run.mrReference ?? ""}${run.jiraKey ? ` (${run.jiraKey})` : ""}`;
}

/** "+36 −4" totals from a diff stat's last line ("2 files changed, 36 insertions(+), 4 deletions(-)"). */
export function statTotals(stat: string | undefined): { files: number; add: number; del: number } {
  const last = stat?.trim().split("\n").pop() ?? "";
  const num = (re: RegExp) => Number(last.match(re)?.[1] ?? 0);
  return { files: num(/(\d+) files? changed/), add: num(/(\d+) insertions?/), del: num(/(\d+) deletions?/) };
}

export interface ThreadKind {
  label: string;
  tone: "err" | "warn" | "";
}

/** A short label for a LinearB comment, from its leading words ("**Possible bug:** …" → "Potential bug"). */
export function threadKind(body: string): ThreadKind | undefined {
  const head = body.slice(0, 120).toLowerCase();
  if (/bug|lỗi|error handling|exception|race/.test(head)) return { label: "Potential bug", tone: "err" };
  if (/secur|bảo mật|inject|leak/.test(head)) return { label: "Security", tone: "err" };
  if (/perf|n\+1|hiệu năng|slow|query per/.test(head)) return { label: "Performance", tone: "warn" };
  if (/renam|naming|đặt tên|đổi tên|name /.test(head)) return { label: "Naming", tone: "" };
  if (/test/.test(head)) return { label: "Test", tone: "" };
  return undefined;
}

/** Steps of the run log: every line is done except the last one while the agent still works. */
export function logSteps(run: Pick<ReviewRun, "log" | "status">): { message: string; at: string; state: "done" | "active" | "error" }[] {
  const working = run.status === "preparing" || run.status === "coding" || run.status === "pushing";
  return run.log.map((l, i) => {
    const last = i === run.log.length - 1;
    return { ...l, state: last && working ? "active" : last && run.status === "failed" ? "error" : "done" };
  });
}
