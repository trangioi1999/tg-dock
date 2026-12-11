// "Ready for test": issues of the active sprint (anyone's) whose Jira status is one of the
// statuses set in Settings › Jira.

import type { SprintIssue } from "../bindings/SprintIssue";

const norm = (s: string) => s.trim().toLowerCase();

/** "PAY-9" before "PAY-10": project, then number. */
function byKey(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** Issues in one of `statuses` (case and spaces ignored), by assignee (unassigned last), then key. */
export function readyForTest(issues: SprintIssue[], statuses: string[]): SprintIssue[] {
  const wanted = new Set(statuses.map(norm).filter(Boolean));
  if (!wanted.size) return [];
  return issues
    .filter((i) => wanted.has(norm(i.status)))
    .sort((a, b) => {
      if (!a.assignee !== !b.assignee) return a.assignee ? -1 : 1;
      return (a.assignee ?? "").localeCompare(b.assignee ?? "") || byKey(a.key, b.key);
    });
}

/** Each status seen in the sprint once (trimmed, first spelling kept): suggestions for Settings. */
export function seenStatuses(issues: SprintIssue[]): string[] {
  const out: string[] = [];
  for (const i of issues) {
    const s = i.status.trim();
    if (s && !out.some((x) => norm(x) === norm(s))) out.push(s);
  }
  return out;
}
