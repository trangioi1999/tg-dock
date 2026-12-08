// Rules of the CRs screen: stage wording and colour, filters, and the sprints CRs were released in.

import type { CrItem } from "../bindings/CrItem";
import type { CrStage } from "../bindings/CrStage";
import type { JiraData } from "../bindings/JiraData";

export const STAGE: Record<CrStage, { label: string; tone: "run" | "queue" | "manual" | "ok" | "muted" }> = {
  inProgress: { label: "In progress", tone: "run" },
  developOpen: { label: "MR into develop", tone: "queue" },
  inDevelop: { label: "In develop", tone: "manual" },
  releaseOpen: { label: "MR into release", tone: "queue" },
  released: { label: "Released", tone: "ok" },
};

export const STAGE_ORDER: CrStage[] = ["inProgress", "developOpen", "inDevelop", "releaseOpen", "released"];

export type CrFilter = "all" | "building" | "develop" | "release" | "released";

export function inFilter(c: CrItem, f: CrFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "building":
      return c.stage === "inProgress" || c.stage === "developOpen";
    case "develop":
      return c.stage === "inDevelop";
    case "release":
      return c.stage === "releaseOpen";
    case "released":
      return c.stage === "released";
  }
}

export function filterCounts(items: CrItem[]): Record<CrFilter, number> {
  const out = { all: 0, building: 0, develop: 0, release: 0, released: 0 };
  for (const c of items) for (const f of Object.keys(out) as CrFilter[]) if (inFilter(c, f)) out[f]++;
  return out;
}

export type CrOwner = "all" | "mine";

/** Epics above my Jira tasks: a CR is mine when I work on one of its tasks. */
export function myEpicKeys(jira: JiraData | undefined): Set<string> {
  const out = new Set<string>();
  if (!jira) return out;
  for (const key of jira.mine) {
    let t = jira.issues[key];
    for (let i = 0; t && i < 4; i++) {
      if (t.level === "epic") out.add(t.key);
      t = t.parentKey ? jira.issues[t.parentKey] : undefined;
    }
  }
  return out;
}

/** Mine: I opened one of its MRs, or one of my Jira tasks sits under its epic. */
export function isMine(c: CrItem, me: string | undefined, epics: Set<string>): boolean {
  return (!!me && c.authors.includes(me)) || epics.has(c.key);
}

/** Filter by stage, free text (key, title, repo, branch) and the sprint it was released in. */
export function applyCrFilter(items: CrItem[], f: CrFilter, query: string, releasedIn?: string): CrItem[] {
  const q = query.trim().toLowerCase();
  return items.filter(
    (c) =>
      inFilter(c, f) &&
      (!releasedIn || c.releasedSprint === releasedIn) &&
      (!q || [c.key, c.summary ?? "", ...c.repos.flatMap((r) => [r.project, r.crBranch, r.release?.targetBranch ?? ""])].some((s) => s.toLowerCase().includes(q))),
  );
}

/** Sprints that saw a release, newest first (by release date). */
export function releaseSprints(items: CrItem[]): string[] {
  const latest = new Map<string, string>();
  for (const c of items) if (c.releasedSprint && c.releasedAt && (latest.get(c.releasedSprint) ?? "") < c.releasedAt) latest.set(c.releasedSprint, c.releasedAt);
  return [...latest].sort((a, b) => b[1].localeCompare(a[1])).map(([s]) => s);
}

/** How many sprints a CR has waited since its develop merge without being released. */
export function waitingSprints(c: CrItem, sprintNames: string[]): number | undefined {
  if (c.stage === "released" || !c.developSprint) return undefined;
  const from = sprintNames.indexOf(c.developSprint);
  const now = sprintNames.length - 1;
  return from >= 0 ? now - from : undefined;
}
