// Link Git work to Jira keys. Pure, used by the webview and the sprint FTE.
//
// Team flow: branch with the Jira key → MR into cr/<EPIC> → cr/<EPIC> merged into develop OR a
// release/x.y branch. Conflict fixes go through a branch named freely but always containing a Jira key.

import type { GitLabData } from "../bindings/GitLabData";
import type { IndexedMr } from "../bindings/IndexedMr";
import type { PushInfo } from "../bindings/PushInfo";

/** Matches the key as a whole token: BB-1 does not match BB-10. */
export function keyPattern(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?![0-9])`, "i");
}

export function mentionsKey(text: string | undefined, key: string): boolean {
  return !!text && keyPattern(key).test(text);
}

export const isIntegrationBranch = (branch: string) => branch === "develop" || /^release\//.test(branch);
export const isCrBranch = (branch: string) => /^cr\//i.test(branch);

const newestFirst = (a: { updatedAt: string }, b: { updatedAt: string }) => b.updatedAt.localeCompare(a.updatedAt);

export interface BranchInfo {
  name: string;
  projectId: number;
  /** ISO 8601 of my last push. */
  lastPushAt: string;
}

export interface TaskGit {
  /** MRs whose source branch or title mention the key, newest first. */
  mrs: IndexedMr[];
  /** Branches I pushed that mention the key, newest first. */
  branches: BranchInfo[];
}

export function gitForKey(key: string, data: Pick<GitLabData, "mrIndex" | "pushes">): TaskGit {
  const mrs = data.mrIndex.filter((mr) => mentionsKey(mr.sourceBranch, key) || mentionsKey(mr.title, key)).sort(newestFirst);
  const byBranch = new Map<string, BranchInfo>();
  for (const push of data.pushes) {
    if (!mentionsKey(push.branch, key) && !mentionsKey(push.commitTitle, key)) continue;
    const id = `${push.projectId}:${push.branch}`;
    const known = byBranch.get(id);
    if (!known || known.lastPushAt < push.at) byBranch.set(id, { name: push.branch, projectId: push.projectId, lastPushAt: push.at });
  }
  return { mrs, branches: [...byBranch.values()].sort((a, b) => b.lastPushAt.localeCompare(a.lastPushAt)) };
}

export type GitTone = "ok" | "run" | "warn" | "err" | "none";

/** One-line summary for a task row. Undefined when there is nothing to say. */
export function taskGitSummary(git: TaskGit): { text: string; tone: GitTone } | undefined {
  const open = git.mrs.find((mr) => mr.state === "opened");
  if (open) {
    const notes = [open.hasConflicts ? "conflict" : "", open.unresolvedThreads ? "có comment chưa resolve" : ""].filter(Boolean);
    return {
      text: `MR ${shortRef(open)} → ${open.targetBranch}${notes.length ? ` · ${notes.join(" · ")}` : ""}`,
      tone: open.hasConflicts ? "warn" : open.unresolvedThreads ? "warn" : "run",
    };
  }
  const merged = git.mrs.find((mr) => mr.state === "merged");
  if (merged) return { text: `Đã merge vào ${merged.targetBranch}`, tone: "ok" };
  if (git.branches[0]) return { text: `${git.branches[0].name} · chưa có MR`, tone: "warn" };
  return undefined;
}

export function shortRef(mr: Pick<IndexedMr, "reference" | "iid">): string {
  return `!${mr.iid}`;
}

export type FlowState = "merged" | "open" | "conflict" | "resolving" | "none";

export interface EpicFlow {
  /** e.g. "cr/BB-10", when found. */
  crBranch?: string;
  state: FlowState;
  /** develop or release/x.y the CR went (or is going) into. */
  target?: string;
  /** MR that merged it (or the open one). */
  mr?: IndexedMr;
  /** Conflict-fix MR (any branch name mentioning the key, into develop/release). */
  resolveMr?: IndexedMr;
  /** The CR → develop/release MR currently has conflicts. */
  hasConflict: boolean;
  /** MRs of child tasks into the CR branch. */
  childMrs: IndexedMr[];
}

/**
 * Where an epic's CR branch stands. `childKeys` are the epic's stories/sub-tasks, used to find
 * the CR branch from child MRs and to spot conflict-fix branches named after a child key.
 */
export function epicFlow(epicKey: string, data: Pick<GitLabData, "mrIndex">, childKeys: string[] = []): EpicFlow {
  const keys = [epicKey, ...childKeys];
  const mentionsAny = (text: string) => keys.some((k) => mentionsKey(text, k));

  const crCandidates = [
    ...data.mrIndex.filter((mr) => isCrBranch(mr.sourceBranch) && mentionsKey(mr.sourceBranch, epicKey)).map((mr) => mr.sourceBranch),
    ...data.mrIndex.filter((mr) => isCrBranch(mr.targetBranch) && mentionsKey(mr.targetBranch, epicKey)).map((mr) => mr.targetBranch),
  ];
  const crBranch = crCandidates[0];
  const childMrs = crBranch ? data.mrIndex.filter((mr) => mr.targetBranch === crBranch).sort(newestFirst) : [];

  const crMrs = crBranch
    ? data.mrIndex.filter((mr) => mr.sourceBranch === crBranch && isIntegrationBranch(mr.targetBranch)).sort(newestFirst)
    : [];
  const resolveMrs = data.mrIndex
    .filter(
      (mr) =>
        mr.sourceBranch !== crBranch &&
        !isCrBranch(mr.sourceBranch) &&
        isIntegrationBranch(mr.targetBranch) &&
        (mentionsKey(mr.sourceBranch, epicKey) || (crBranch !== undefined && mentionsAny(mr.sourceBranch) && /conflict|resolve|fix/i.test(mr.sourceBranch))),
    )
    .sort(newestFirst);

  const openCr = crMrs.find((mr) => mr.state === "opened");
  const hasConflict = !!openCr?.hasConflicts;
  const merged = [...crMrs, ...resolveMrs].find((mr) => mr.state === "merged");
  if (merged) return { crBranch, state: "merged", target: merged.targetBranch, mr: merged, resolveMr: resolveMrs.includes(merged) ? merged : undefined, hasConflict: false, childMrs };

  const openResolve = resolveMrs.find((mr) => mr.state === "opened");
  if (openResolve) return { crBranch, state: "resolving", target: openResolve.targetBranch, mr: openCr, resolveMr: openResolve, hasConflict, childMrs };
  if (openCr) return { crBranch, state: hasConflict ? "conflict" : "open", target: openCr.targetBranch, mr: openCr, hasConflict, childMrs };
  return { crBranch, state: "none", hasConflict: false, childMrs };
}

/** Pushes on a local date (YYYY-MM-DD) that mention the key, by branch name or commit title. */
export function pushesForKeyOn(pushes: PushInfo[], key: string, dateKey: string, localDate: (iso: string) => string): PushInfo[] {
  return pushes.filter((p) => localDate(p.at) === dateKey && (mentionsKey(p.branch, key) || mentionsKey(p.commitTitle, key)));
}
