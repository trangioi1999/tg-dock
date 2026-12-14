// Setup helpers: what scanned local repos tell us about GitLab, and deploy components made from
// them, so a team with many repos does not type each one in.

import type { DeployComponentConfig } from "../bindings/DeployComponentConfig";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import type { FoundPrefix } from "../bindings/FoundPrefix";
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

/** Longest leading run of segments every path shares: [a,b,c] and [a,b,d] → "a/b". */
function commonPath(paths: string[][]): string {
  if (!paths.length) return "";
  const out: string[] = [];
  for (let i = 0; paths.every((p) => i < p.length && p[i] === paths[0][i]); i++) out.push(paths[0][i]);
  return out.join("/");
}

/** The host most scanned repos come from: that is the team's GitLab. */
export function mainHost(found: RepoCandidate[]): string | null {
  return byCount(found.filter((x) => x.project).map((x) => remoteHost(x.remote)).filter((h): h is string => !!h))[0] ?? null;
}

/** GitLab settings the picked repos suggest: base URL of the main host and its top-level groups. */
export function suggestGitlab(picked: RepoCandidate[]): { baseUrl: string | null; groups: string[] } {
  const host = mainHost(picked);
  const onHost = picked.filter((x) => x.project && (!host || remoteHost(x.remote) === host));
  const tops = byCount(onHost.map((x) => x.project!.split("/")[0]).filter((g) => g && !/^\d+$/.test(g)));
  // The deepest group all repos under a top-level group share: a top-level group like "ocb" is
  // often private to the user (GitLab answers 404), while ocb/credit/bpa, the team's own, is not.
  const groups = tops.map((top) => {
    const parents = onHost.map((x) => x.project!.split("/").slice(0, -1)).filter((p) => p[0] === top);
    return commonPath(parents) || top;
  });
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
  /** Project and tag prefix: one repo can give several rows, one per prefix its tags use. */
  key: string;
  component: DeployComponentConfig;
  guess: TagGuess | null;
  /** The prefix found in the tags that this row stands for. */
  found?: FoundPrefix;
  /** Already a component: shown, not added. */
  existing: boolean;
}

export const rowKey = (project: string, prefix: string) => `${project.toLowerCase()}\n${prefix}`;

/** Every prefix found for a project; older answers only carried the most used one. */
function foundOf(guess: TagGuess | null): FoundPrefix[] {
  if (!guess) return [];
  if (guess.prefixes?.length) return guess.prefixes;
  return guess.prefix !== undefined ? [{ prefix: guess.prefix, latest: guess.latest ?? "", count: 1 }] : [];
}

/** "host-v" → "host", "release-" → "release"; "" for "v" or no prefix. */
export function nameFromPrefix(prefix: string): string {
  return prefix
    .replace(/[-_./]+$/, "")
    .replace(/(^|[-_./])v$/i, "")
    .replace(/[-_./]+$/, "");
}

/**
 * Rows for `projects`. A project gives one row per tag prefix its tags use (a repo can hold
 * several components: host-v…, editor-v…), its existing components marked as such. A project
 * without tags gives one row with an empty prefix (bare "1.2.3" tags). Names come from the
 * project when it has one component, from the prefix when it has several.
 */
export function componentRows(projects: string[], existing: DeployComponentConfig[], guesses: TagGuess[] | null): RepoComponentRow[] {
  const taken = existing.map((c) => c.name);
  const rows: RepoComponentRow[] = [];
  let added = 0;
  for (const project of uniqueProjects(projects)) {
    const olds = existing.filter((c) => c.project.toLowerCase() === project.toLowerCase());
    const guess = guesses?.find((g) => g.project === project) ?? null;
    const found = foundOf(guess);
    for (const old of olds) rows.push({ key: rowKey(project, old.tagPrefix), component: old, guess, found: found.find((f) => f.prefix === old.tagPrefix), existing: true });
    const fresh = found.filter((f) => !olds.some((o) => o.tagPrefix === f.prefix));
    const shared = olds.length + found.length > 1;
    const add = (prefix: string, f?: FoundPrefix) => {
      const c = componentFor(project, existing.length + added++, taken);
      const fromPrefix = shared ? nameFromPrefix(prefix) : "";
      if (fromPrefix) {
        // A prefix name taken elsewhere: put the repo in front ("mfe-editor"), or use the repo's
        // own name when the prefix is that name already ("payment-service" for payment-v).
        const short = componentFor(project, 0).name;
        const last = project.split("/").pop() ?? project;
        const alt = short === fromPrefix ? last : `${short}-${fromPrefix}`;
        c.name = [fromPrefix, alt].find((n) => !taken.includes(n)) ?? `${alt}-${added}`;
      }
      c.tagPrefix = prefix;
      taken.push(c.name);
      rows.push({ key: rowKey(project, prefix), component: c, guess, found: f, existing: false });
    };
    for (const f of fresh) add(f.prefix, f);
    if (!olds.length && !found.length) add("");
  }
  return rows;
}

/** Ticked at first: new rows whose prefix was found in the tags (those are the ones deployed by tag). */
export function defaultComponentPicks(rows: RepoComponentRow[]): Set<string> {
  return new Set(rows.filter((r) => !r.existing && r.found).map((r) => r.key));
}

/** How a tag prefix reads in a table: an empty one means bare version tags. */
export function prefixLabel(prefix: string): string {
  return prefix ? `${prefix}1.2.3` : "1.2.3 (no prefix)";
}

// --- first-run flow by the tools you use ---

export type StepId = "uses" | "repos" | "gitlab" | "jira" | "deploy" | "agent" | "ready";
/** "gitlab" here means a git host, GitLab or GitHub: the guide's "Git only" choice. */
export type Uses = "jira" | "gitlab" | "both";
export type GitHostId = "gitlab" | "github";
type HasToken = { jira: boolean; gitlab: boolean; github?: boolean };

/**
 * The first-run steps for the tools you use: Jira only (BA/BU) skips repos, the git host, deploy
 * and agent. On GitHub, deploy and the LinearB agent (GitLab only for now) are skipped too.
 */
export function flowFor(uses: Uses, host: GitHostId = "gitlab"): StepId[] {
  if (uses === "jira") return ["uses", "jira", "ready"];
  const gitlabOnly: StepId[] = host === "gitlab" ? ["deploy", "agent"] : [];
  if (uses === "gitlab") return ["uses", "repos", "gitlab", ...gitlabOnly, "ready"];
  return ["uses", "repos", "gitlab", "jira", ...gitlabOnly, "ready"];
}

/** Whether a step's token is saved: the git host step needs the chosen host's token. */
function tokenSaved(step: "jira" | "gitlab", host: GitHostId, hasToken: HasToken): boolean {
  return step === "jira" ? hasToken.jira : host === "github" ? !!hasToken.github : hasToken.gitlab;
}

/** After importing a team config (everything but tokens): the first token step still missing its
 * token, else the step right after the flow's last token step. */
export function afterImport(uses: Uses, hasToken: HasToken, host: GitHostId = "gitlab"): StepId {
  const flow = flowFor(uses, host);
  const tokenSteps = flow.filter((s): s is "jira" | "gitlab" => s === "jira" || s === "gitlab");
  const missing = tokenSteps.find((s) => !tokenSaved(s, host, hasToken));
  if (missing) return missing;
  return flow[flow.indexOf(tokenSteps[tokenSteps.length - 1]) + 1] ?? "ready";
}

/** Where importing a team config lands. On "which tools" it stays: the tools aren't chosen yet, and
 * Continue then goes to `afterImport` for the choice made. Elsewhere, straight to `afterImport`. */
export function importLanding(from: StepId, uses: Uses, hasToken: HasToken, host: GitHostId = "gitlab"): StepId {
  return from === "uses" ? "uses" : afterImport(uses, hasToken, host);
}

/** The git host the picked repos point at: GitHub when most come from github.com, else GitLab. */
export function guessHost(picked: RepoCandidate[]): GitHostId | null {
  const host = mainHost(picked);
  return host === null ? null : host === "github.com" ? "github" : "gitlab";
}

/** GitHub settings the picked repos suggest: the host's URL and the repos on it, as owner/repo. */
export function suggestGithub(picked: RepoCandidate[]): { baseUrl: string | null; repos: string[] } {
  const host = mainHost(picked);
  const repos = picked.filter((x) => x.project && (!host || remoteHost(x.remote) === host)).map((x) => x.project!);
  return { baseUrl: host ? `https://${host}` : null, repos: uniqueProjects(repos.filter((r) => /^[^/]+\/[^/]+$/.test(r))) };
}
