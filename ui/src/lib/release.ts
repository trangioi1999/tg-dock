// Rules of the Releases screen: how issues group, where their code is (from the CR data, by epic
// key), when Jira and the code disagree, and whose CRs are "mine".

import type { CrItem } from "../bindings/CrItem";
import type { CrStage } from "../bindings/CrStage";
import type { ReleaseIssue } from "../bindings/ReleaseIssue";
import type { ReleaseUser } from "../bindings/ReleaseUser";
import type { ReleaseVersion } from "../bindings/ReleaseVersion";

/** Groups in display order. In BB's workflow UAT, Pilot and Production Ready are all category
 *  Done, yet none of them means "live": each keeps its own group. */
export const GROUP_ORDER = ["todo", "Production Ready", "Pilot Testing", "UAT testing"] as const;
export const TODO = "todo";

export type GroupTone = "todo" | "pr" | "pilot" | "uat" | "other";

export function groupOf(i: ReleaseIssue): string {
  return i.statusCategory === "done" ? i.status : TODO;
}

export function groupLabel(g: string): string {
  return g === TODO ? "Not done" : g;
}

export function groupTone(g: string): GroupTone {
  switch (g) {
    case TODO:
      return "todo";
    case "Production Ready":
      return "pr";
    case "Pilot Testing":
      return "pilot";
    case "UAT testing":
      return "uat";
    default:
      return "other";
  }
}

export interface IssueGroup {
  id: string;
  issues: ReleaseIssue[];
}

/** Not done first, then the known done statuses, then any other status by name. */
export function groupIssues(issues: ReleaseIssue[]): IssueGroup[] {
  const map = new Map<string, ReleaseIssue[]>();
  for (const i of issues) {
    const g = groupOf(i);
    const list = map.get(g);
    if (list) list.push(i);
    else map.set(g, [i]);
  }
  const known = GROUP_ORDER as readonly string[];
  const rest = [...map.keys()].filter((k) => !known.includes(k)).sort((a, b) => a.localeCompare(b));
  return [...known, ...rest].filter((k) => map.has(k)).map((id) => ({ id, issues: map.get(id)! }));
}

export const isNotDone = (i: ReleaseIssue) => i.statusCategory !== "done";

/** Where the code of an issue is: the CR of its key (or of its parent epic). */
export type CodeStage = CrStage | "none" | "unknown";

export interface CodeInfo {
  stage: CodeStage;
  cr?: CrItem;
}

/** `old`: the release is older than the CR history, so a missing CR says nothing about the code. */
export function codeOf(i: ReleaseIssue, crs: Map<string, CrItem> | undefined, old = false): CodeInfo {
  if (!crs) return { stage: "unknown" };
  const cr = crs.get(i.key) ?? (i.parentKey ? crs.get(i.parentKey) : undefined);
  return cr ? { stage: cr.stage, cr } : { stage: old ? "unknown" : "none" };
}

/** The release date is further back than the CR history reaches (`days`). */
export function beyondHistory(v: ReleaseVersion, today: Date, days: number): boolean {
  return !!v.releaseDate && -daysUntil(v.releaseDate, today) > days;
}

/** Jira says UAT or later, but the code is not in a release branch yet. Unknown code never counts. */
export function isMismatch(i: ReleaseIssue, code: CodeInfo): boolean {
  return i.statusCategory === "done" && code.stage !== "released" && code.stage !== "unknown";
}

/** Mine: assigned to me, or a CR I opened an MR on, or a CR above one of my Jira tasks. */
export function isMineIssue(i: ReleaseIssue, me: ReleaseUser | undefined, code: CodeInfo, myCr: (c: CrItem) => boolean): boolean {
  return (!!me && i.assignee?.id === me.id) || (!!code.cr && myCr(code.cr));
}

export function mineReasons(i: ReleaseIssue, me: ReleaseUser | undefined, code: CodeInfo, gitlabMe: string | undefined, myEpics: Set<string>): string[] {
  const out: string[] = [];
  if (me && i.assignee?.id === me.id) out.push("assigned to you");
  if (code.cr && gitlabMe && code.cr.authors.includes(gitlabMe)) out.push(`you opened an MR on cr/${code.cr.key}`);
  if (code.cr && myEpics.has(code.cr.key)) out.push("one of your tasks is under this epic");
  return out;
}

/** Whole days from `today` to `date` (YYYY-MM-DD), negative when past. */
export function daysUntil(date: string, today: Date): number {
  const [y, m, d] = date.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - now) / 86_400_000);
}

/** "04/12/2026" from "2026-12-04". */
export function dmy(date: string | undefined): string {
  if (!date) return "—";
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

export type VersionFilter = "open" | "released" | "all";

export function filterVersions(v: ReleaseVersion[], f: VersionFilter, query: string): ReleaseVersion[] {
  const q = query.trim().toLowerCase();
  return v.filter((x) => (f === "all" || (f === "released") === x.released) && (!q || `${x.name} ${x.description ?? ""}`.toLowerCase().includes(q)));
}

/** The release to open first: the nearest unreleased one (overdue first), else the newest. */
export function defaultVersion(v: ReleaseVersion[], today: Date): ReleaseVersion | undefined {
  const open = v.filter((x) => !x.released && x.releaseDate);
  const overdue = open.filter((x) => daysUntil(x.releaseDate!, today) < 0).sort((a, b) => a.releaseDate!.localeCompare(b.releaseDate!));
  if (overdue.length) return overdue[0];
  const next = open.sort((a, b) => a.releaseDate!.localeCompare(b.releaseDate!))[0];
  return next ?? v[0];
}
