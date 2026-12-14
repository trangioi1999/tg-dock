// The Settings form edits a flat draft keyed like `settings_patch` ("jira.baseUrl"); saving sends
// only the keys that changed.

import type { Config } from "../bindings/Config";

export const DRAFT_KEYS = [
  "jira.deployment",
  "jira.baseUrl",
  "jira.email",
  "jira.jql",
  "jira.maxResults",
  "jira.readyForTestStatuses",
  "gitlab.baseUrl",
  "gitlab.groupIds",
  "gitlab.projectIds",
  "gitlab.crHistoryDays",
  "gitHost",
  "github.baseUrl",
  "github.repos",
  "github.includeDrafts",
  "sprint.boardId",
  "sprint.hoursPerDay",
  "sprint.workDays",
  "cache.ttlSeconds",
  "deploy.components",
  "deploy.branches",
  "deploy.presets",
  "deploy.autoRetry",
  "deploy.autoRunStages",
  "repos",
  "review.linearbBot",
  "review.worktreeRoot",
  "review.ide",
  "agent.default",
  "agent.maxParallel",
  "agent.timeoutMinutes",
  "agent.claude.model",
  "ui.theme",
  "system.tray",
  "system.launchAtLogin",
  "system.pollMinutes",
  "system.autoUpdate",
  "notify.linearbNew",
  "notify.agentDone",
  "notify.tagPipelineFailed",
  "notify.tagPipelineSuccess",
  "notify.tagPipelineManual",
  "notify.mrReviewNew",
  "notify.mrActivity",
] as const;

export type DraftKey = (typeof DRAFT_KEYS)[number];
export type Draft = Record<DraftKey, unknown>;

export type SettingsTab = "jira" | "gitlab" | "linearb" | "repos" | "sprint" | "deploy" | "agent" | "quick" | "notify" | "system";

export function tabOf(key: string): SettingsTab {
  if (key.startsWith("jira.")) return "jira";
  // The "gitlab" section is Git host: GitLab or GitHub, whichever is chosen.
  if (key.startsWith("gitlab.") || key.startsWith("github.") || key === "gitHost") return "gitlab";
  if (key === "review.linearbBot") return "linearb";
  if (key === "repos" || key.startsWith("review.")) return "repos";
  if (key.startsWith("sprint.")) return "sprint";
  if (key.startsWith("deploy.")) return "deploy";
  if (key.startsWith("agent.")) return "agent";
  if (key.startsWith("notify.")) return "notify";
  return "system";
}

function get(obj: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

export function toDraft(config: Config): Draft {
  return Object.fromEntries(DRAFT_KEYS.map((k) => [k, structuredClone(get(config, k))])) as Draft;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Keys whose value differs from the saved config. */
export function changedKeys(config: Config, draft: Draft): DraftKey[] {
  return DRAFT_KEYS.filter((k) => !same(get(config, k), draft[k]));
}

export function patchOf(config: Config, draft: Draft): Record<string, unknown> {
  return Object.fromEntries(changedKeys(config, draft).map((k) => [k, draft[k]]));
}

/** "bb, bb/platform\n12" → ["bb", "bb/platform", "12"] (no blanks, no repeats). */
export function splitItems(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
}

/** Phrases that may hold spaces ("Ready for test"): split on commas and semicolons only; duplicates
 * ignoring case are dropped, the first spelling stays. */
export function splitPhrases(text: string): string[] {
  const out: string[] = [];
  for (const p of text.split(/[,;]+/).map((s) => s.trim()).filter(Boolean)) {
    if (!out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out;
}

/** Bytes as "412 MB". */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${i === 0 ? n : n.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} ${units[i]}`;
}
