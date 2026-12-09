// Setup helpers: what scanned local repos tell us about GitLab, and deploy components made from
// them, so a team with many repos does not type each one in.

import type { DeployComponentConfig } from "../bindings/DeployComponentConfig";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import type { TagGuess } from "../bindings/TagGuess";

/** Host of a git remote: "git@gl.acme.vn:bb/x.git", "ssh://git@gl.acme.vn:2222/bb/x", "https://gl.acme.vn/bb/x" → "gl.acme.vn". */
export function remoteHost(remote: string | undefined | null): string | null {
  const r = (remote ?? "").trim();
  if (!r) return null;
  const url = r.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/]+)/i);
  if (url) return url[1].toLowerCase();
  const scp = r.match(/^(?:[^@/]+@)?([^:/]+):(?!\/)/);
  return scp ? scp[1].toLowerCase() : null;
}

/** Items by how often they occur, most first; ties keep first-seen order. */
function byCount(items: string[]): string[] {
  const counts = new Map<string, number>();
  for (const x of items) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([x]) => x);
}

/** The host most scanned repos come from: that is the team's GitLab. */
export function mainHost(found: RepoCandidate[]): string | null {
  return byCount(found.filter((x) => x.project).map((x) => remoteHost(x.remote)).filter((h): h is string => !!h))[0] ?? null;
}

/** GitLab settings the picked repos suggest: base URL of the main host and its top-level groups. */
export function suggestGitlab(picked: RepoCandidate[]): { baseUrl: string | null; groups: string[] } {
  const host = mainHost(picked);
  const onHost = picked.filter((x) => x.project && (!host || remoteHost(x.remote) === host));
  const groups = byCount(onHost.map((x) => x.project!.split("/")[0]).filter((g) => g && !/^\d+$/.test(g)));
  return { baseUrl: host ? `https://${host}` : null, groups };
}

/**
 * Which scanned repos to tick at first: the ones TG Dock already knows; otherwise every repo on
 * the main host (a GitHub dotfiles repo next to 100 GitLab ones stays unticked).
 */
export function defaultPicks(found: RepoCandidate[]): Set<string> {
  const withProject = found.filter((x) => x.project);
  const known = withProject.filter((x) => x.known);
  if (known.length) return new Set(known.map((x) => x.path));
  const host = mainHost(found);
  return new Set(withProject.filter((x) => !host || remoteHost(x.remote) === host).map((x) => x.path));
}

/** Add a new scan's results to earlier ones (several folders), by path. */
export function mergeFound(before: RepoCandidate[] | null, next: RepoCandidate[]): RepoCandidate[] {
  const all = [...(before ?? [])];
  for (const x of next) if (!all.some((y) => y.path === x.path)) all.push(x);
  return all;
}

/** Unique projects, first-seen order, case-insensitively. */
export function uniqueProjects(projects: string[]): string[] {
  const seen = new Set<string>();
  return projects.filter((p) => {
    const k = p.toLowerCase();
    if (!p || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Component colours: hex and name. */
export const SWATCHES = [
  ["#f2640c", "Orange"],
  ["#12b76a", "Green"],
  ["#1f6bff", "Blue"],
  ["#7a5af8", "Violet"],
  ["#e5372b", "Red"],
  ["#0ea5e9", "Sky"],
  ["#667085", "Grey"],
] as const;

/** A component for a project: "bb/payment/payment-service" → "payment". The tag prefix starts empty (tags like "1.4.0"). */
export function componentFor(project: string, i: number, taken: string[] = []): DeployComponentConfig {
  const last = project.split("/").pop() ?? project;
  const short = last.replace(/[-_](service|svc|app|api)$/i, "") || last;
  // Fall back to the full project name when the short one is already used.
  const name = taken.includes(short) ? last : short;
  return { name, project, tagPrefix: "", icon: null, color: SWATCHES[i % SWATCHES.length][0] };
}

/**
 * Prefix for another component on a repo that already has some: when every component there tags
 * "<name>-v" (host-v, editor-v…), the new one follows; otherwise `null` (the user picks one).
 */
export function sharedPrefix(project: string, name: string, others: DeployComponentConfig[]): string | null {
  const same = others.filter((o) => o.project === project);
  return name && same.length && same.every((o) => o.tagPrefix === `${o.name}-v`) ? `${name}-v` : null;
}

/** One row of "deploy components from repos": the component to add and what GitLab said. */
export interface RepoComponentRow {
  component: DeployComponentConfig;
  guess: TagGuess | null;
  /** Already a component: shown, not added. */
  existing: boolean;
}

/**
 * Rows for `projects`: names from the project, tag prefix from its tags when GitLab knows it,
 * otherwise empty (bare "1.2.3" tags).
 */
export function componentRows(projects: string[], existing: DeployComponentConfig[], guesses: TagGuess[] | null): RepoComponentRow[] {
  const taken = existing.map((c) => c.name);
  return uniqueProjects(projects).map((project, i) => {
    const old = existing.find((c) => c.project.toLowerCase() === project.toLowerCase());
    const guess = guesses?.find((g) => g.project === project) ?? null;
    if (old) return { component: old, guess, existing: true };
    const c = componentFor(project, existing.length + i, taken);
    taken.push(c.name);
    if (guess?.prefix !== undefined) c.tagPrefix = guess.prefix;
    return { component: c, guess, existing: false };
  });
}

/** Ticked at first: new projects that already have version tags (those are the ones deployed by tag). */
export function defaultComponentPicks(rows: RepoComponentRow[]): Set<string> {
  return new Set(rows.filter((r) => !r.existing && r.guess?.prefix !== undefined).map((r) => r.component.project));
}

/** How a tag prefix reads in a table: an empty one means bare version tags. */
export function prefixLabel(prefix: string): string {
  return prefix ? `${prefix}1.2.3` : "1.2.3 (no prefix)";
}
