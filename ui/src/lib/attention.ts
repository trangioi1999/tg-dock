// What is waiting on me, newest first: MRs to review, deploys that need a click or failed, LinearB
// comments on my MRs and agent runs ready for approval. Home's "Waiting on you" shows the top of
// this list; the bell lists all of it and remembers which ones I have already seen.

import type { BoardState } from "../bindings/BoardState";
import type { ReviewRun } from "../bindings/ReviewRun";
import { actionLabel, nextAction } from "./deploy";

export type AttentionKind = "mr" | "deployFailed" | "deployWaiting" | "linearb" | "agentDone";

export interface AttentionItem {
  /** Stable across refreshes while the thing itself is unchanged, so "seen" survives a sync. */
  id: string;
  kind: AttentionKind;
  title: string;
  sub: string;
  /** ISO 8601, when known. */
  at?: string;
  screen: "mr" | "deploy" | "review";
  focus?: { kind: "mr" | "deploy" | "review"; id: string };
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function attentionItems(b: BoardState | null, runs: ReviewRun[]): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const m of b?.mr.data?.review ?? []) {
    if (m.approvedByMe) continue;
    out.push({
      id: `mr:${m.projectId}:${m.iid}:${m.updatedAt}`,
      kind: "mr",
      title: `${m.author?.name ?? "Someone"} asked you to review !${m.iid}`,
      sub: m.title,
      at: m.updatedAt,
      screen: "mr",
      focus: { kind: "mr", id: `${m.projectId}:${m.iid}` },
    });
  }
  for (const c of b?.deploy.data?.components ?? []) {
    const next = nextAction(c.stages);
    if (!next) continue;
    const failed = next.job.action === "retry";
    out.push({
      id: `deploy:${c.name}:${c.latestTag ?? ""}:${next.stage.name}:${failed ? "failed" : "waiting"}`,
      kind: failed ? "deployFailed" : "deployWaiting",
      title: failed ? `${capitalize(next.stage.name)} pipeline failed` : `${c.name} waiting for ${next.stage.name}`,
      sub: `${c.latestTag ?? "no tag"} · ${actionLabel(next)}`,
      at: c.latestAt,
      screen: "deploy",
      focus: { kind: "deploy", id: c.name },
    });
  }
  for (const i of b?.linearb.data?.items ?? []) {
    if (!i.threads.length) continue;
    const newest = i.threads.map((t) => t.createdAt).sort().pop();
    out.push({
      id: `linearb:${i.mr.projectId}:${i.mr.iid}:${i.threads.length}:${newest ?? ""}`,
      kind: "linearb",
      title: `${plural(i.threads.length, "LinearB comment")} on !${i.mr.iid}`,
      sub: i.mr.title,
      at: newest,
      screen: "review",
      focus: { kind: "review", id: `${i.mr.projectId}:${i.mr.iid}` },
    });
  }
  for (const r of runs) {
    if (r.status !== "awaiting_approval") continue;
    out.push({
      id: `run:${r.id}:awaiting`,
      kind: "agentDone",
      title: `${r.agent === "claude" ? "Claude Code" : "Kiro"} fixed ${plural(r.discussionIds.length, "comment")} on ${r.mrReference ?? `!${r.mrIid}`}`,
      sub: "Review the diff before pushing",
      at: r.createdAt,
      screen: "review",
      focus: { kind: "review", id: `${r.projectId}:${r.mrIid}` },
    });
  }
  // Newest first; items without a time go last, in the order above.
  return out.map((x, i) => ({ x, i })).sort((a, b) => (b.x.at ?? "").localeCompare(a.x.at ?? "") || a.i - b.i).map(({ x }) => x);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SEEN_KEY = "tg-dock.seenAttention";

export function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Remembers these ids as seen; keeps only ids still in `current`, so the list does not grow forever. */
export function saveSeen(seen: Set<string>, current: AttentionItem[]): void {
  const live = new Set(current.map((x) => x.id));
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].filter((id) => live.has(id))));
}
