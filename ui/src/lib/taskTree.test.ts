import { describe, expect, it } from "vitest";
import { gitlabData, jiraData, sprintReport } from "../mock/fixtures";
import { todayKey } from "./due";
import { flowPill, rowGitChip, taskGitView } from "./taskGit";
import { NO_EPIC, ancestorsOf, buildRows, myLogs, progressOf, tabCounts } from "./taskTree";

const today = todayKey();
const base = { query: "", collapsed: {}, today };

describe("buildRows", () => {
  it("shows my tasks under their epic and story", () => {
    const rows = buildRows(jiraData(), { ...base, tab: "mine", view: "tree" });
    expect(rows.map((r) => `${r.depth}:${r.id}`)).toEqual(["0:PAY-400", "1:PAY-410", "2:PAY-415", "2:PAY-416", "2:PAY-414", "1:PAY-411", "2:PAY-418", "0:BB-120", "1:BB-131"]);
  });

  it("collapses a node", () => {
    const rows = buildRows(jiraData(), { ...base, tab: "mine", view: "tree", collapsed: { "PAY-410": true } });
    expect(rows.find((r) => r.id === "PAY-410")?.expanded).toBe(false);
    expect(rows.some((r) => r.id === "PAY-415")).toBe(false);
  });

  it("filters by due date and by search", () => {
    const due = buildRows(jiraData(), { ...base, tab: "due", view: "list" });
    expect(due.map((r) => r.id)).toEqual(["PAY-415", "PAY-416"]);
    const found = buildRows(jiraData(), { ...base, tab: "sprint", view: "tree", query: "ví điện" });
    expect(found.map((r) => r.id)).toEqual(["PAY-400", "PAY-411"]);
  });

  it("puts issues without an epic in a group", () => {
    const data = jiraData();
    data.issues["X-1"] = { ...data.issues["BB-131"]!, key: "X-1", parentKey: undefined, level: "standard" };
    data.tree.push({ key: "X-1", children: [] });
    data.mine.push("X-1");
    const rows = buildRows(data, { ...base, tab: "mine", view: "tree" });
    expect(rows.at(-2)?.id).toBe(NO_EPIC);
    expect(rows.at(-1)).toMatchObject({ id: "X-1", depth: 1 });
  });

  it("lists with the parent path", () => {
    const rows = buildRows(jiraData(), { ...base, tab: "mine", view: "list" });
    expect(rows[0]).toMatchObject({ id: "PAY-415", path: "PAY-400 › PAY-410" });
  });
});

describe("task helpers", () => {
  it("counts tabs, progress, ancestors and my logs", () => {
    const data = jiraData();
    expect(tabCounts(data, today)).toEqual({ mine: 5, due: 2, sprint: 7 });
    expect(progressOf(data.tree[0], data.issues)).toEqual({ done: 0, total: 4 });
    expect(ancestorsOf(data.issues["PAY-415"]!, data).map((t) => t.key)).toEqual(["PAY-400", "PAY-410"]);
    const logs = myLogs(sprintReport(), "PAY-415");
    expect(logs.length).toBeGreaterThan(0);
    expect(myLogs(sprintReport(), "NOPE-1")).toEqual([]);
  });
});

describe("taskGitView", () => {
  it("joins branches, MRs, LinearB, the epic flow and the pipeline", () => {
    const view = taskGitView(jiraData().issues["PAY-415"]!, jiraData(), gitlabData());
    expect(view.branches[0]).toMatchObject({ name: "feature/PAY-415-partial-refund", project: "bb/payment-service", commits: 4 });
    expect(view.mrs.map((x) => x.mr.iid)).toEqual([482]);
    expect(view.linearb?.count).toBe(3);
    expect(view.epic?.flow).toMatchObject({ crBranch: "cr/PAY-400", state: "conflict" });
    expect(flowPill(view.epic!.flow).text).toBe("MR !470 open, has conflicts");
    expect(view.pipeline?.item.id).toBe(88213);
    expect(rowGitChip(view)).toEqual({ text: "MR !482 · pipeline passed", tone: "none" });
  });

  it("says when there is only a branch", () => {
    const g = gitlabData();
    g.mrIndex = [];
    g.mergeRequests = [];
    const view = taskGitView(jiraData().issues["PAY-415"]!, jiraData(), g);
    expect(rowGitChip(view)).toEqual({ text: "Branch, no MR yet", tone: "warn" });
  });
});
