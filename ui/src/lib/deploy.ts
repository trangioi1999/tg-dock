// Rules of the Deploy screen: next tag, what can be tagged from a branch, filters, groups and the
// one action a tag pipeline offers now.

import type { Bump } from "../bindings/Bump";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { DeployJob } from "../bindings/DeployJob";
import type { DeployPreset } from "../bindings/DeployPreset";
import type { DeployStage } from "../bindings/DeployStage";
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

export function canTag(c: DeployComponent, branch: string): boolean {
  return !c.error && (aheadOf(c, branch) ?? 0) > 0 && c.branches.some((b) => b.name === branch && !b.missing);
}

export const isFailed = (c: DeployComponent) => c.pipeline?.status === "failed" || !!c.stages?.some((s) => s.status === "failed");

export function matches(c: DeployComponent, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || c.name.toLowerCase().includes(q) || c.project.toLowerCase().includes(q) || (c.latestTag ?? "").toLowerCase().includes(q);
}

export function applyFilter(list: DeployComponent[], filter: DeployFilter, selected: string[], branch: string, query: string): DeployComponent[] {
  return list.filter((c) => {
    if (!matches(c, query)) return false;
    if (filter === "ahead") return canTag(c, branch);
    if (filter === "selected") return selected.includes(c.name);
    if (filter === "failed") return isFailed(c);
    return true;
  });
}

export function filterCounts(list: DeployComponent[], selected: string[], branch: string): Record<DeployFilter, number> {
  return {
    all: list.length,
    ahead: list.filter((c) => canTag(c, branch)).length,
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
      const last = c.group.split("/").pop() || "Khác";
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
  picks.push({ id: "ahead", label: "Mọi thứ có commit mới", names: list.filter((c) => canTag(c, branch)).map((c) => c.name) });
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

export function actionLabel(a: { stage: DeployStage; job: DeployJob }): string {
  return `${a.job.action === "retry" ? "Chạy lại" : "Chạy"} ${a.stage.name}`;
}

/** One line under the stage chips. */
export function pipelineLine(c: DeployComponent): string {
  if (!c.latestTag) return "Chưa có tag nào";
  if (!c.pipeline) return "Tag chưa có pipeline";
  if (!c.stages?.length) return c.pipeline.rawStatus;
  const open = c.stages.find((s) => s.status !== "success" && s.status !== "skipped");
  if (!open) return `Đã chạy xong tới ${c.stages[c.stages.length - 1].name}`;
  if (open.status === "manual") return `Chờ bạn chạy tay ${open.name}`;
  if (open.status === "failed") return `${open.jobs.find((j) => j.status === "failed")?.name ?? open.name} lỗi`;
  return pipelineSummary(c.stages);
}

/** Selected names that still make sense on this branch, in list order. */
export function keepSelectable(list: DeployComponent[], selected: string[], branch: string): string[] {
  return list.filter((c) => selected.includes(c.name) && canTag(c, branch)).map((c) => c.name);
}
