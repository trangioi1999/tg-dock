import { describe, expect, it } from "vitest";
import type { SprintIssue } from "../bindings/SprintIssue";
import { readyForTest, seenStatuses } from "./readyForTest";

const issue = (key: string, status: string, assignee?: string): SprintIssue => ({
  key,
  summary: key,
  issueType: "Story",
  subtask: false,
  status,
  statusCategory: "inprogress",
  assignee,
  mine: false,
  url: "",
});

const issues = [issue("A-10", "UAT testing", "Bình"), issue("A-9", "ready for test ", "Bình"), issue("A-2", "In Progress", "An"), issue("A-3", "Ready for Test")];

describe("readyForTest", () => {
  it("keeps issues whose status is listed, ignoring case and spaces", () => {
    expect(readyForTest(issues, ["Ready for test", " UAT Testing"]).map((i) => i.key)).toEqual(["A-9", "A-10", "A-3"]);
  });
  it("sorts by assignee, unassigned last, then by key number", () => {
    const list = [issue("B-2", "QA", "Chi"), issue("B-1", "QA"), issue("B-11", "QA", "An"), issue("B-3", "QA", "An")];
    expect(readyForTest(list, ["qa"]).map((i) => i.key)).toEqual(["B-3", "B-11", "B-2", "B-1"]);
  });
  it("lists nothing without statuses", () => {
    expect(readyForTest(issues, [])).toEqual([]);
  });
  it("seenStatuses lists each status once, trimmed, first spelling kept", () => {
    expect(seenStatuses(issues)).toEqual(["UAT testing", "ready for test", "In Progress"]);
  });
});
