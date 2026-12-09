// Rules of the Deploy screen: next tag, what can be tagged from a branch, filters, groups and the
// one action a tag pipeline offers now.

import type { Bump } from "../bindings/Bump";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { DeployJob } from "../bindings/DeployJob";
import type { DeployPreset } from "../bindings/DeployPreset";
import type { DeployStage } from "../bindings/DeployStage";
import type { TagWatch } from "../bindings/TagWatch";
import { pipelineSummary } from "./pipeline";

export type DeployFilter = "all" | "ahead" | "selected" | "failed";

export function bumpVersion([major, minor, patch]: [number, number, number], bump: Bump): [number, number, number] {
  if (bump === "major") return [major + 1, 0, 0];
  if (bump === "minor") return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

/** Same rule as the core: largest tag + 1 (from 0.0.0 when there is no tag yet). */
export function nextTag(c: Pick<DeployComponent, "tagPrefix" | "latestVersion">, bump: Bump): string {
  return c.tagPrefix + bumpVersion(c.latestVersion ?? [0, 0, 0], bump).join(".");
}

/** Commits `branch` has beyond the latest tag; undefined when unknown. */
export function aheadOf(c: DeployComponent, branch: string): number | undefined {
  return c.ahead.find((a) => a.branch === branch)?.commits;
}

/** Any component whose branch exists can get a tag: with nothing new it is a redeploy of the same
 * commit, which is what a dependency change needs. */
export function canTag(c: DeployComponent, branch: string): boolean {
  return !c.error && c.branches.some((b) => b.name === branch && !b.missing);
}

/** The branch has commits the latest tag doesn't. */
export function hasNew(c: DeployComponent, branch: string): boolean {
  return canTag(c, branch) && (aheadOf(c, branch) ?? 0) > 0;
}

export const isFailed = (c: DeployComponent) => c.pipeline?.status === "failed" || !!c.stages?.some((s) => s.status === "failed");

export function matches(c: DeployComponent, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || c.name.toLowerCase().includes(q) || c.project.toLowerCase().includes(q) || (c.latestTag ?? "").toLowerCase().includes(q);
}

export function applyFilter(list: DeployComponent[], filter: DeployFilter, selected: string[], branch: string, query: string): DeployComponent[] {
  return list.filter((c) => {
    if (!matches(c, query)) return false;
    if (filter === "ahead") return hasNew(c, branch);
    if (filter === "selected") return selected.includes(c.name);
    if (filter === "failed") return isFailed(c);
    return true;
  });
}

export function filterCounts(list: DeployComponent[], selected: string[], branch: string): Record<DeployFilter, number> {
  return {
    all: list.length,
    ahead: list.filter((c) => hasNew(c, branch)).length,
    selected: selected.length,
    failed: list.filter(isFailed).length,
  };
}

export interface DeployGroup {
  id: string;
  label: string;
  items: DeployComponent[];
}

/** Groups in first-seen order; the label is the group's last path segment. */
export function groupsOf(list: DeployComponent[]): DeployGroup[] {
  const out: DeployGroup[] = [];
  for (const c of list) {
    let g = out.find((x) => x.id === c.group);
    if (!g) {
      const last = c.group.split("/").pop() || "Other";
      g = { id: c.group, label: last.charAt(0).toUpperCase() + last.slice(1), items: [] };
      out.push(g);
    }
    g.items.push(c);
  }
  return out;
}

export interface QuickPick {
  id: string;
  label: string;
  names: string[];
  preset?: boolean;
}

/** Saved presets, then every group, then "everything with new commits"; only taggable names. */
export function quickPicks(list: DeployComponent[], presets: DeployPreset[], branch: string): QuickPick[] {
  const taggable = (names: string[]) => names.filter((n) => list.some((c) => c.name === n && canTag(c, branch)));
  const picks: QuickPick[] = presets.map((p) => ({ id: `p:${p.name}`, label: p.name, names: taggable(p.components), preset: true }));
  for (const g of groupsOf(list)) if (g.items.length > 1) picks.push({ id: `g:${g.id}`, label: g.label, names: taggable(g.items.map((c) => c.name)) });
  picks.push({ id: "ahead", label: "Everything with new commits", names: list.filter((c) => hasNew(c, branch)).map((c) => c.name) });
  return picks.filter((p) => p.names.length > 0);
}

/** The one job the tag pipeline lets me run now: the first actionable job of the first open stage. */
export function nextAction(stages: DeployStage[] | undefined): { stage: DeployStage; job: DeployJob } | undefined {
  for (const stage of stages ?? []) {
    if (stage.status === "success" || stage.status === "skipped") continue;
    const job = stage.jobs.find((j) => j.action);
    return job ? { stage, job } : undefined;
  }
  return undefined;
}

/** "deploy dev" / "deploy-uat" / "production" → "dev" / "uat" / "prod"; other stages keep their name. */
export function stageLabel(name: string): string {
  const m = /(?:^|[^a-z])(dev|uat|qa|stag(?:e|ing)|prod(?:uction)?)(?:[^a-z]|$)/i.exec(name);
  if (!m) return name;
  const e = m[1].toLowerCase();
  return e.startsWith("prod") ? "prod" : e.startsWith("stag") ? "staging" : e;
}

const WORST: DeployStage["status"][] = ["failed", "running", "pending", "manual", "canceled", "unknown", "skipped", "success"];

/**
 * The stage chips of a row: the first stage (build) and one chip per environment, so
 * "deploy dev" and "smoke dev" become one "dev" chip with the worse of their statuses.
 * Stages that belong to no environment (tests between deploys) are left to the canvas.
 */
export function flowStages(stages: DeployStage[] | undefined): { label: string; status: DeployStage["status"] }[] {
  const all = stages ?? [];
  if (!all.some((s) => stageLabel(s.name) !== s.name)) return all.map((s) => ({ label: s.name, status: s.status }));
  const out: { label: string; status: DeployStage["status"] }[] = [];
  all.forEach((s, i) => {
    const label = stageLabel(s.name);
    if (label === s.name && i > 0) return;
    const last = out[out.length - 1];
    if (last && last.label === label) {
      if (WORST.indexOf(s.status) < WORST.indexOf(last.status)) last.status = s.status;
    } else out.push({ label, status: s.status });
  });
  // Once a stage failed, later manual gates can't be run yet: show them as plain, not as "▸ run".
  const failed = out.findIndex((s) => s.status === "failed");
  if (failed >= 0) for (const s of out.slice(failed + 1)) if (s.status === "manual") s.status = "unknown";
  return out;
}

export function actionLabel(a: { stage: DeployStage; job: DeployJob }): string {
  return `${a.job.action === "retry" ? "Retry" : "Run"} ${stageLabel(a.stage.name)}`;
}

/** "1m 20s" since the job started (or until it finished). */
export function jobElapsed(j: DeployJob, now = Date.now()): string | undefined {
  if (!j.startedAt) return undefined;
  const end = j.finishedAt ? Date.parse(j.finishedAt) : now;
  const s = Math.max(0, Math.round((end - Date.parse(j.startedAt)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

/** One line under the stage chips. `watch` is TG Dock's watch of a tag it just created. */
export function pipelineLine(c: DeployComponent, watch?: TagWatch): string {
  if (!c.latestTag) return "No tag yet";
  if (!c.pipeline) {
    // GitLab takes a few seconds to start a tag pipeline: don't call a fresh tag "no pipeline".
    if (watch && watch.tag === c.latestTag) {
      if (watch.pipeline) return `Pipeline ${watch.pipeline.rawStatus}…`;
      return watch.timedOut || watch.done ? "GitLab didn't start a pipeline for this tag" : "Waiting for GitLab to start the pipeline…";
    }
    return "No pipeline for this tag";
  }
  if (!c.stages?.length) return c.pipeline.rawStatus;
  const open = c.stages.find((s) => s.status !== "success" && s.status !== "skipped");
  if (!open) return `Deployed through ${stageLabel(c.stages[c.stages.length - 1].name)}`;
  if (open.status === "manual") return `Waiting for you to run ${stageLabel(open.name)}`;
  if (open.status === "failed") return `${open.jobs.find((j) => j.status === "failed")?.name ?? open.name} failed`;
  if (open.status === "running") {
    const t = jobElapsed(open.jobs.find((j) => j.status === "running") ?? open.jobs[0]);
    return `Running ${stageLabel(open.name)}${t ? ` · ${t}` : ""}`;
  }
  return pipelineSummary(c.stages);
}

export type PipelineTone = "ok" | "run" | "queue" | "manual" | "fail" | "muted";

/** Colour of the line under the stage chips, matching `pipelineLine`. */
export function pipelineTone(c: DeployComponent, watch?: TagWatch): PipelineTone {
  if (!c.latestTag) return "muted";
  if (!c.pipeline) {
    if (watch && watch.tag === c.latestTag && !watch.timedOut && !watch.done) return watch.pipeline?.status === "running" ? "run" : "queue";
    return "muted";
  }
  if (!c.stages?.length) return "muted";
  const open = c.stages.find((s) => s.status !== "success" && s.status !== "skipped");
  if (!open) return "ok";
  switch (open.status) {
    case "failed":
      return "fail";
    case "running":
      return "run";
    case "manual":
      return "manual";
    case "pending":
      return "queue";
    default:
      return "muted";
  }
}

/** Selected names that still make sense on this branch, in list order. */
export function keepSelectable(list: DeployComponent[], selected: string[], branch: string): string[] {
  return list.filter((c) => selected.includes(c.name) && canTag(c, branch)).map((c) => c.name);
}

/** A new tag in a summary line: the tag itself when it names the component ("host-v1.0.13"),
 * else with the component in front ("loan 3.6.10"). Never rewritten: this is the tag GitLab gets. */
export function tagLabel(name: string, tag: string): string {
  return tag.toLowerCase().includes(name.toLowerCase()) ? tag : `${name} ${tag}`;
}
