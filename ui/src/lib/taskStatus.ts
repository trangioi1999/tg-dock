// Status of stories and epics: Jira does not move them when their subtasks move, so TG Dock
// notices when the children say otherwise and offers the change.

import type { JiraData } from "../bindings/JiraData";
import type { JiraTransition } from "../bindings/JiraTransition";
import type { StatusCategory } from "../bindings/StatusCategory";
import type { TaskItem } from "../bindings/TaskItem";

/** Direct children of an issue among the loaded issues. */
export function childrenOf(task: TaskItem, data: JiraData): TaskItem[] {
  return Object.values(data.issues).filter((x): x is TaskItem => !!x && x.parentKey === task.key && x.key !== task.key);
}

export interface StatusHint {
  target: Extract<StatusCategory, "inprogress" | "done">;
  /** Why, e.g. "All 4 subtasks are done". */
  reason: string;
}

/**
 * What a story's or epic's status should probably be, from its children:
 * every child done → Done; still To Do while a child has started → In Progress. `null` when it fits.
 */
export function statusHint(task: TaskItem, children: TaskItem[]): StatusHint | null {
  if (task.level === "subtask" || children.length === 0) return null;
  const noun = (n: number) => (task.level === "epic" ? (n === 1 ? "issue" : "issues") : n === 1 ? "subtask" : "subtasks");
  const done = children.filter((c) => c.statusCategory === "done").length;
  if (done === children.length && task.statusCategory !== "done")
    return { target: "done", reason: children.length === 1 ? `Its only ${noun(1)} is done` : `All ${children.length} ${noun(children.length)} are done` };
  const started = children.filter((c) => c.statusCategory === "inprogress" || c.statusCategory === "done").length;
  if (task.statusCategory === "todo" && started > 0) return { target: "inprogress", reason: `${started} of ${children.length} ${noun(children.length)} started` };
  return null;
}

/** The transition to use for a hint: one leading to that status category, plain names first ("Done", "In Progress"). */
export function transitionFor(list: JiraTransition[], target: StatusCategory): JiraTransition | undefined {
  const fits = list.filter((t) => t.toCategory === target);
  const plain = target === "done" ? /^(done|closed|resolved)$/i : /^in ?progress$/i;
  return fits.find((t) => plain.test(t.toStatus) && !t.hasScreen) ?? fits.find((t) => !t.hasScreen) ?? fits[0];
}
