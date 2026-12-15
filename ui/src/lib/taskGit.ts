// What GitLab knows about one Jira task: branches I pushed, MRs that mention the key, the epic's CR
// flow, the newest pipeline of those branches, and open LinearB comments on my MRs.

import type { GitLabData } from "../bindings/GitLabData";
import type { IndexedMr } from "../bindings/IndexedMr";
import type { JiraData } from "../bindings/JiraData";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { PipelineItem } from "../bindings/PipelineItem";
import type { PipelineStatus } from "../bindings/PipelineStatus";
import type { TaskItem } from "../bindings/TaskItem";
import { epicFlow, gitForKey, mentioning, type EpicFlow, type GitTone } from "./gitLinks";
import { ancestorsOf, descendantKeys, findNode } from "./taskTree";

export interface TaskBranch {
  name: string;
  project?: string;
  lastPushAt: string;
  commits: number;
}

export interface TaskMr {
  mr: IndexedMr;
  /** The same MR from "my open MRs", which carries the pipeline and LinearB count. */
  mine?: MergeRequestItem;
}

export interface TaskGitView {
  branches: TaskBranch[];
  mrs: TaskMr[];
  /** My open MR with the most unresolved LinearB comments. */
  linearb?: { count: number; mr: MergeRequestItem };
  epic?: { key: string; flow: EpicFlow };
  pipeline?: { project: string; item: PipelineItem };
}

/** "group/project" from a reference like "group/project!12". */
export function projectOfReference(reference: string): string {
  return reference.split("!")[0];
}

const paths = new WeakMap<GitLabData, Map<number, string>>();

function projectPaths(gitlab: GitLabData): Map<number, string> {
  let out = paths.get(gitlab);
  if (!out) {
    out = new Map();
    for (const mr of [...gitlab.mrIndex, ...gitlab.mergeRequests]) out.set(mr.projectId, projectOfReference(mr.reference));
    paths.set(gitlab, out);
  }
  return out;
}

export function taskGitView(task: TaskItem, jira: JiraData, gitlab: GitLabData): TaskGitView {
  const paths = projectPaths(gitlab);
  const git = gitForKey(task.key, gitlab);
  const commits = (branch: string, projectId: number) =>
    gitlab.pushes.filter((p) => p.branch === branch && p.projectId === projectId).reduce((n, p) => n + p.commitCount, 0);
  const branches = git.branches.map((b) => ({ name: b.name, project: paths.get(b.projectId), lastPushAt: b.lastPushAt, commits: commits(b.name, b.projectId) }));

  const mineMrs = gitlab.mergeRequests;
  const mrs = git.mrs.map((mr) => ({ mr, mine: mineMrs.find((m) => m.projectId === mr.projectId && m.iid === mr.iid) }));
  // My open MRs that mention the key but are not in the group index (no group configured).
  for (const m of mentioning(mineMrs, task.key, (x) => [x.sourceBranch, x.title])) {
    if (mrs.some((x) => x.mine === m)) continue;
    mrs.push({ mr: fromItem(m), mine: m });
  }

  const withLinearb = mrs.map((x) => x.mine).filter((m): m is MergeRequestItem => !!m && m.linearbOpen > 0);
  withLinearb.sort((a, b) => b.linearbOpen - a.linearbOpen);
  const linearb = withLinearb[0] ? { count: withLinearb[0].linearbOpen, mr: withLinearb[0] } : undefined;

  const epicTask = task.level === "epic" ? task : ancestorsOf(task, jira).find((a) => a.level === "epic");
  const epicNode = epicTask ? findNode(jira.tree, epicTask.key) : undefined;
  const epic = epicTask && epicNode ? { key: epicTask.key, flow: epicFlow(epicTask.key, gitlab, descendantKeys(epicNode).slice(1)) } : undefined;

  const refs = new Set([...branches.map((b) => b.name), ...mrs.map((x) => x.mr.sourceBranch)]);
  let pipeline: TaskGitView["pipeline"];
  for (const p of gitlab.projects) {
    for (const item of p.pipelines) {
      if (!refs.has(item.ref)) continue;
      if (!pipeline || pipeline.item.updatedAt < item.updatedAt) pipeline = { project: p.project, item };
    }
  }
  return { branches, mrs, linearb, epic, pipeline };
}

function fromItem(m: MergeRequestItem): IndexedMr {
  return {
    iid: m.iid,
    projectId: m.projectId,
    reference: m.reference,
    title: m.title,
    sourceBranch: m.sourceBranch,
    targetBranch: m.targetBranch,
    state: "opened",
    draft: m.draft,
    hasConflicts: false,
    unresolvedThreads: m.unresolvedThreads > 0,
    updatedAt: m.updatedAt,
    url: m.url,
  };
}

const PIPELINE_TEXT: Partial<Record<PipelineStatus, { text: string; tone: GitTone }>> = {
  success: { text: "pipeline passed", tone: "ok" },
  failed: { text: "pipeline failed", tone: "err" },
  running: { text: "pipeline running", tone: "run" },
  pending: { text: "pipeline pending", tone: "run" },
  manual: { text: "waiting for manual run", tone: "warn" },
};

export function pipelineText(status: PipelineStatus | undefined): { text: string; tone: GitTone } | undefined {
  return status ? PIPELINE_TEXT[status] : undefined;
}

/** Short chip for a task row: the open MR and its pipeline, else the merged MR, else my branch. */
export function rowGitChip(view: TaskGitView): { text: string; tone: GitTone } | undefined {
  const open = view.mrs.find((x) => x.mr.state === "opened");
  if (open) {
    if (open.mr.hasConflicts) return { text: `MR !${open.mr.iid} · conflict`, tone: "warn" };
    const p = pipelineText(open.mine?.pipeline?.status);
    return { text: `MR !${open.mr.iid}${p ? ` · ${p.text}` : " open"}`, tone: p?.tone === "err" ? "err" : "none" };
  }
  const merged = view.mrs.find((x) => x.mr.state === "merged");
  if (merged) return { text: `Merged into ${merged.mr.targetBranch}`, tone: "ok" };
  if (view.branches[0]) return { text: "Branch, no MR yet", tone: "warn" };
  return undefined;
}

/** Text for the epic's CR line ("MR !470 mở · có conflict"). */
export function flowPill(flow: EpicFlow): { text: string; tone: GitTone } {
  const ref = flow.mr ? `MR !${flow.mr.iid}` : "MR";
  switch (flow.state) {
    case "merged":
      return { text: `merged${flow.resolveMr ? ` via ${flow.resolveMr.sourceBranch}` : ""}`, tone: "ok" };
    case "open":
      return { text: `${ref} open`, tone: "run" };
    case "conflict":
      return { text: `${ref} open, has conflicts`, tone: "warn" };
    case "resolving":
      return { text: `${ref} has conflicts, resolving`, tone: "warn" };
    case "none":
      return { text: "no MR yet", tone: "none" };
  }
}

export interface SubtaskGit {
  task: TaskItem;
  /** Branch / MR line, as on the task row; `undefined` when nothing is pushed yet. */
  chip?: { text: string; tone: GitTone };
  /** Its MR is merged and none is open. */
  merged: boolean;
  /** A branch or an MR exists. */
  started: boolean;
}

/**
 * A story has no branch of its own: the code goes on its subtasks' feature branches. Where each
 * subtask's code is, and how many are merged.
 */
export function subtasksGit(children: TaskItem[], jira: JiraData, gitlab: GitLabData): { rows: SubtaskGit[]; merged: number; started: number } {
  const rows = children.map((task) => {
    const view = taskGitView(task, jira, gitlab);
    const open = view.mrs.some((x) => x.mr.state === "opened");
    const merged = !open && view.mrs.some((x) => x.mr.state === "merged");
    return { task, chip: rowGitChip(view), merged, started: merged || open || view.mrs.length > 0 || view.branches.length > 0 };
  });
  return { rows, merged: rows.filter((r) => r.merged).length, started: rows.filter((r) => r.started).length };
}
