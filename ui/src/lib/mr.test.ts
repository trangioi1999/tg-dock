import { describe, expect, it } from "vitest";
import { mrLists } from "../mock/fixtures";
import { approvalText, fileDiff, isOpen, jiraKeyOf, roleText, stateOf, waitingFor } from "./mr";

describe("mr helpers", () => {
  const lists = mrLists();
  it("reads keys, approvals and roles", () => {
    const mr = lists.review[0];
    expect(jiraKeyOf(mr)).toBe("BB-140");
    expect(jiraKeyOf({ title: "no key", sourceBranch: "feature/PAY-9-x" })).toBe("PAY-9");
    expect(approvalText(mr)).toBe("1/2 approved");
    expect(waitingFor(mr, "review")).toEqual({ text: "Waiting on you", tone: "warn" });
    expect(waitingFor(lists.review[2], "review").text).toBe("You approved");
    expect(waitingFor(lists.assigned[0], "assigned").text).toBe("Waiting on Quang Huy");
    expect(waitingFor(lists.created[0], "created").text).toBe("Needs 1 more approval");
    expect(roleText(lists.created[0], "created")).toBe("Created by you, reviewers: Quang Huy");
  });

  it("does not call an MR approved when no approval is required and nobody approved", () => {
    // GitLab Free: no rule, so `left` is 0 without any approval.
    const free = { ...lists.created[0], reviewers: [], approvals: { approvedBy: [], left: 0 } };
    expect(waitingFor(free, "created")).toEqual({ text: "No reviewer", tone: "warn" });
    const someone = { ...free, approvals: { approvedBy: [{ username: "lan", name: "Lan" }], left: 0 } };
    expect(waitingFor(someone, "created")).toEqual({ text: "Approved", tone: "ok" });
  });

  it("turns GitLab hunks into a parsed file", () => {
    const f = fileDiff({ oldPath: "a.ts", newPath: "a.ts", newFile: false, renamedFile: false, deletedFile: false, diff: "@@ -1,2 +1,2 @@\n-old\n+new\n same\n", additions: 1, deletions: 1, tooLarge: false, collapsed: false });
    expect(f?.status).toBe("modified");
    expect(f?.hunks[0].lines.map((l) => l.kind)).toEqual(["del", "add", "ctx"]);
    const added = fileDiff({ oldPath: "b.ts", newPath: "b.ts", newFile: true, renamedFile: false, deletedFile: false, diff: "@@ -0,0 +1 @@\n+x\n", additions: 1, deletions: 0, tooLarge: false, collapsed: false });
    expect(added?.status).toBe("added");
  });
});

describe("MR state", () => {
  it("reads GitLab's state", () => {
    expect(stateOf({ state: "merged", draft: false }).text).toBe("Merged");
    expect(stateOf({ state: "closed", draft: false }).text).toBe("Closed");
    expect(stateOf({ state: "opened", draft: true }).text).toBe("Draft");
    expect(stateOf({ state: "opened", draft: false }).text).toBe("Open");
  });
  it("treats a list item without a state as open", () => {
    expect(isOpen({ state: "" })).toBe(true);
    expect(isOpen({ state: "opened" })).toBe(true);
    expect(isOpen({ state: "merged" })).toBe(false);
  });
});
