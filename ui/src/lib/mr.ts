// Text and small rules for the Merge Request screen.

import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { MrFile } from "../bindings/MrFile";
import { parseUnifiedDiff, type DiffFile } from "./diff";

export type MrTab = "review" | "assigned" | "created" | "all";

/** Words for the git host an item comes from: GitHub says "#12" and "PR", GitLab "!12" and "MR". */
export function hostWords(source: string | undefined): { host: string; ref: (iid: number) => string; mr: string; mrs: string } {
  return source === "github"
    ? { host: "GitHub", ref: (iid) => `#${iid}`, mr: "PR", mrs: "PRs" }
    : { host: "GitLab", ref: (iid) => `!${iid}`, mr: "MR", mrs: "MRs" };
}

/** An MR's GitLab state as a pill: "Merged", "Open", "Closed". */
export function stateOf(mr: Pick<MergeRequestItem, "state" | "draft">): { text: string; pill: "green" | "blue" | "grey" | "red" } {
  if (mr.state === "merged") return { text: "Merged", pill: "green" };
  if (mr.state === "closed") return { text: "Closed", pill: "red" };
  if (mr.state === "locked") return { text: "Locked", pill: "grey" };
  return { text: mr.draft ? "Draft" : "Open", pill: mr.draft ? "grey" : "blue" };
}

/** An MR that can still be approved or merged (the four lists only hold open ones). */
export const isOpen = (mr: Pick<MergeRequestItem, "state">) => !mr.state || mr.state === "opened";

const JIRA_KEY = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/;

/** First Jira key in the title or the source branch. */
export function jiraKeyOf(mr: Pick<MergeRequestItem, "title" | "sourceBranch">): string | undefined {
  return mr.title.match(JIRA_KEY)?.[1] ?? mr.sourceBranch.match(JIRA_KEY)?.[1];
}

export function projectOf(mr: Pick<MergeRequestItem, "reference">): string {
  return mr.reference.split("!")[0];
}

/** "1/2 approve" (or just the count when GitLab has no required number). */
export function approvalText(mr: MergeRequestItem): string {
  const got = mr.approvals.approvedBy.length;
  return mr.approvals.required ? `${got}/${mr.approvals.required} approved` : `${got} approved`;
}

/** Who the MR is waiting for, from my point of view. */
export function waitingFor(mr: MergeRequestItem, tab: MrTab): { text: string; tone: "warn" | "ok" | "" } {
  if (mr.draft) return { text: "Draft", tone: "" };
  if (tab === "review") return mr.approvedByMe ? { text: "You approved", tone: "ok" } : { text: "Waiting on you", tone: "warn" };
  // `left` is 0 whenever no approval is required (GitLab Free): only a met rule means approved.
  if (mr.approvals.required && mr.approvals.left === 0) return { text: "Approved", tone: "ok" };
  const pending = mr.reviewers.filter((r) => !mr.approvals.approvedBy.some((a) => a.username === r.username));
  if (pending.length) return { text: `Waiting on ${pending.map((p) => p.name).join(", ")}`, tone: "" };
  if (mr.approvals.left) return { text: `Needs ${mr.approvals.left} more approval${mr.approvals.left === 1 ? "" : "s"}`, tone: "warn" };
  if (mr.approvals.approvedBy.length) return { text: "Approved", tone: "ok" };
  return { text: mr.reviewers.length ? "Waiting on reviewers" : "No reviewer", tone: "warn" };
}

export function roleText(mr: MergeRequestItem, tab: MrTab): string {
  if (tab === "review") return "You are a reviewer";
  if (tab === "assigned") return "Assigned to you";
  const reviewers = mr.reviewers.map((r) => r.name).join(", ");
  return reviewers ? `Created by you, reviewers: ${reviewers}` : "Created by you";
}

/** GitLab gives hunks only; add the headers the diff parser expects. */
export function fileDiff(file: MrFile): DiffFile | undefined {
  const head = `diff --git a/${file.oldPath} b/${file.newPath}\n${file.newFile ? "new file mode 100644\n" : ""}${file.deletedFile ? "deleted file mode 100644\n" : ""}${
    file.renamedFile ? `rename from ${file.oldPath}\nrename to ${file.newPath}\n` : ""
  }--- ${file.newFile ? "/dev/null" : `a/${file.oldPath}`}\n+++ ${file.deletedFile ? "/dev/null" : `b/${file.newPath}`}\n`;
  return parseUnifiedDiff(head + file.diff)[0];
}

export const filePath = (f: Pick<MrFile, "newPath" | "oldPath" | "deletedFile">) => (f.deletedFile ? f.oldPath : f.newPath);

/** localStorage key for "viewed" checkboxes: they reset when new commits arrive. */
export const viewedKey = (mr: Pick<MergeRequestItem, "projectId" | "iid" | "headSha">) => `tg-dock.viewed.${mr.projectId}.${mr.iid}.${mr.headSha}`;
