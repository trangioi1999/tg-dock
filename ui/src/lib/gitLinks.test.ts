import { describe, expect, it } from "vitest";
import type { IndexedMr } from "../bindings/IndexedMr";
import type { PushInfo } from "../bindings/PushInfo";
import { epicFlow, gitForKey, keyPattern, keysIn, mentioning, mentionsKey, pushesForKeyOn, taskGitSummary } from "./gitLinks";

let iid = 0;
const mr = (source: string, target: string, state: IndexedMr["state"], extra: Partial<IndexedMr> = {}): IndexedMr => ({
  iid: ++iid, projectId: 1, reference: `g/p!${iid}`, title: source, sourceBranch: source, targetBranch: target, state,
  draft: false, hasConflicts: false, unresolvedThreads: false, updatedAt: `2026-10-${String(10 + iid).padStart(2, "0")}T00:00:00Z`, url: `https://gl/${iid}`, ...extra,
});
const push = (branch: string, at: string, commitTitle?: string): PushInfo => ({ projectId: 1, branch, at, commitTitle, commitCount: 1 });

describe("key matching", () => {
  it("matches whole keys only", () => {
    expect(mentionsKey("feature/BB-142-api", "BB-142")).toBe(true);
    expect(mentionsKey("feature/bb-142", "BB-142")).toBe(true);
    expect(mentionsKey("feature/BB-1420", "BB-142")).toBe(false);
    expect(mentionsKey("feature/XBB-142", "BB-142")).toBe(false);
    expect(mentionsKey("BB-142: fix", "BB-142")).toBe(true);
    expect(keyPattern("A.B-1").test("AxB-1")).toBe(false);
  });
});

describe("gitForKey / taskGitSummary", () => {
  it("finds MRs and pushed branches", () => {
    const data = {
      mrIndex: [mr("feature/BB-142-api", "cr/BB-10", "opened", { unresolvedThreads: true }), mr("feature/BB-1420", "cr/BB-10", "opened")],
      pushes: [push("feature/BB-142-api", "2026-10-27T03:00:00Z"), push("feature/BB-142-api", "2026-10-28T03:00:00Z"), push("feature/BB-150", "2026-10-28T03:00:00Z")],
    };
    const git = gitForKey("BB-142", data);
    expect(git.mrs).toHaveLength(1);
    expect(git.branches).toEqual([{ name: "feature/BB-142-api", projectId: 1, lastPushAt: "2026-10-28T03:00:00Z" }]);
    expect(taskGitSummary(git)).toEqual({ text: `MR !${git.mrs[0].iid} → cr/BB-10 · unresolved comments`, tone: "warn" });
    expect(taskGitSummary(gitForKey("BB-150", data))).toEqual({ text: "feature/BB-150, no MR yet", tone: "warn" });
    expect(taskGitSummary(gitForKey("BB-999", data))).toBeUndefined();
  });

  it("reports merged MRs", () => {
    const git = gitForKey("BB-145", { mrIndex: [mr("feature/BB-145", "cr/BB-10", "merged")], pushes: [] });
    expect(taskGitSummary(git)).toEqual({ text: "Merged into cr/BB-10", tone: "ok" });
  });
});

describe("epicFlow", () => {
  it("finds the CR branch from child MRs and reports it merged into develop", () => {
    const index = [mr("feature/BB-142", "cr/BB-10", "merged"), mr("cr/BB-10", "develop", "merged", { mergedAt: "2026-10-25T00:00:00Z" })];
    const flow = epicFlow("BB-10", { mrIndex: index });
    expect(flow).toMatchObject({ crBranch: "cr/BB-10", state: "merged", target: "develop", hasConflict: false });
    expect(flow.childMrs).toHaveLength(1);
  });

  it("handles release targets", () => {
    const flow = epicFlow("BB-30", { mrIndex: [mr("cr/BB-30", "release/0.3", "opened")] });
    expect(flow).toMatchObject({ state: "open", target: "release/0.3" });
  });

  it("reports conflicts and conflict-fix branches with any name containing the key", () => {
    const conflict = mr("cr/BB-20", "develop", "opened", { hasConflicts: true });
    expect(epicFlow("BB-20", { mrIndex: [conflict] })).toMatchObject({ state: "conflict", hasConflict: true });

    const resolving = [conflict, mr("tung/fix-merge-BB-20", "develop", "opened")];
    const flow = epicFlow("BB-20", { mrIndex: resolving });
    expect(flow.state).toBe("resolving");
    expect(flow.resolveMr?.sourceBranch).toBe("tung/fix-merge-BB-20");
    expect(flow.hasConflict).toBe(true);

    const done = [...resolving, mr("tung/fix-merge-BB-20-v2", "develop", "merged")];
    expect(epicFlow("BB-20", { mrIndex: done })).toMatchObject({ state: "merged", target: "develop" });
  });

  it("accepts conflict-fix branches named after a child key", () => {
    const index = [mr("cr/BB-20", "develop", "opened", { hasConflicts: true }), mr("resolve-conflict-BB-21", "develop", "opened")];
    expect(epicFlow("BB-20", { mrIndex: index }, ["BB-21"]).state).toBe("resolving");
    // A child feature branch into develop that is not a conflict fix is ignored.
    expect(epicFlow("BB-20", { mrIndex: [index[0], mr("feature/BB-21", "develop", "opened")] }, ["BB-21"]).state).toBe("conflict");
  });

  it("returns none when nothing is known", () => {
    expect(epicFlow("BB-99", { mrIndex: [] })).toEqual({ crBranch: undefined, state: "none", hasConflict: false, childMrs: [] });
  });
});

describe("pushes", () => {
  it("filters pushes by key and local date", () => {
    const pushes = [push("feature/BB-1", "2026-10-28T02:00:00Z"), push("main", "2026-10-28T03:00:00Z", "BB-1: fix"), push("feature/BB-1", "2026-10-27T02:00:00Z")];
    expect(pushesForKeyOn(pushes, "BB-1", "2026-10-28", (iso) => iso.slice(0, 10))).toHaveLength(2);
  });
});

describe("key index", () => {
  const texts = ["feature/BB-12_fix", "AB_BB-3 and bb-4", "xBB-5", "BB-10", "release/1.2", "BB-1-2 refactor", "fix: [BB-7]", ""];
  const keys = ["BB-12", "BB-3", "AB_BB-3", "BB-4", "BB-5", "XBB-5", "BB-1", "BB-10", "BB-7", "BB-2"];

  it("finds exactly the keys mentionsKey finds", () => {
    for (const t of texts) for (const k of keys) expect(keysIn(t).includes(k.toUpperCase()), `${k} in "${t}"`).toBe(mentionsKey(t, k));
  });

  it("returns the items mentioning a key in list order, any case", () => {
    const list = texts.map((title, i) => ({ id: i, title }));
    const by = (x: { title: string }) => [x.title];
    for (const k of keys) {
      expect(mentioning(list, k, by).map((x) => x.id)).toEqual(list.filter((x) => mentionsKey(x.title, k)).map((x) => x.id));
      expect(mentioning(list, k.toLowerCase(), by)).toEqual(mentioning(list, k, by));
    }
  });
});
