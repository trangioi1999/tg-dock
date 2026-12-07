import { describe, expect, it } from "vitest";
import { linearbData } from "../mock/fixtures";
import type { ReviewRun } from "../bindings/ReviewRun";
import { activeRunOf, defaultMessage, groupByProject, hasRepo, latestRunOf, logSteps, sortThreads, statTotals, stepOf, threadKind } from "./review";

const run = (over: Partial<ReviewRun>): ReviewRun => ({ id: "r", status: "coding", agent: "claude", projectId: 1, mrIid: 2, discussionIds: ["a"], log: [], resolvedIds: [], createdAt: "2026-12-07T00:00:00Z", ...over });

describe("review helpers", () => {
  it("groups MRs by project and checks repos", () => {
    const groups = groupByProject(linearbData());
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.flatMap((g) => g.items).length).toBe(linearbData().items.length);
    expect(hasRepo([{ path: "~/x", project: "BB/App" }], "bb/app")).toBe(true);
  });

  it("finds the run of an MR", () => {
    const runs = [run({ id: "old", status: "done", createdAt: "2026-12-06T00:00:00Z" }), run({ id: "new", status: "failed", createdAt: "2026-12-07T00:00:00Z" })];
    expect(activeRunOf(runs, 1, 2)).toBeUndefined();
    expect(latestRunOf(runs, 1, 2)?.id).toBe("new");
    expect(latestRunOf([...runs, run({ id: "live", status: "paused" })], 1, 2)?.id).toBe("live");
  });

  it("sorts threads, steps and messages", () => {
    const t = (path: string | undefined, line: number) => ({ id: `${path}${line}`, author: "b", body: "", path, line, createdAt: "", replies: 0, resolved: false });
    expect(sortThreads([t(undefined, 1), t("b.ts", 2), t("a.ts", 9), t("a.ts", 3)]).map((x) => x.id)).toEqual(["a.ts3", "a.ts9", "b.ts2", "undefined1"]);
    expect(stepOf("awaiting_approval")).toEqual({ step: "push", done: ["pick", "fix"] });
    expect(defaultMessage({ discussionIds: ["a", "b"], mrReference: "bb/app!12", jiraKey: "PAY-1" })).toBe("fix: address 2 review comments on bb/app!12 (PAY-1)");
    expect(statTotals(" a | 3 ++-\n 2 files changed, 36 insertions(+), 4 deletions(-)")).toEqual({ files: 2, add: 36, del: 4 });
    expect(statTotals(" 1 file changed, 1 insertion(+)")).toEqual({ files: 1, add: 1, del: 0 });
  });
});

describe("thread kinds and log steps", () => {
  it("labels comments", () => {
    expect(threadKind("**Possible bug:** `amount` can be negative")?.label).toBe("Potential bug");
    expect(threadKind("Consider renaming `tmp` to `remaining`")?.label).toBe("Naming");
    expect(threadKind("This loop runs a query per item (N+1).")?.label).toBe("Performance");
    expect(threadKind("Looks fine")).toBeUndefined();
  });

  it("marks the last log line active while working", () => {
    const log = [
      { at: "1", message: "a" },
      { at: "2", message: "b" },
    ];
    expect(logSteps({ log, status: "coding" }).map((s) => s.state)).toEqual(["done", "active"]);
    expect(logSteps({ log, status: "failed" }).map((s) => s.state)).toEqual(["done", "error"]);
    expect(logSteps({ log, status: "awaiting_approval" }).map((s) => s.state)).toEqual(["done", "done"]);
  });
});
