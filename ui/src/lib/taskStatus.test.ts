import { describe, expect, it } from "vitest";
import type { JiraTransition } from "../bindings/JiraTransition";
import type { TaskItem } from "../bindings/TaskItem";
import { statusHint, transitionFor } from "./taskStatus";

const t = (key: string, statusCategory: TaskItem["statusCategory"], level: TaskItem["level"] = "subtask"): TaskItem =>
  ({ source: "jira", key, title: key, status: statusCategory, statusCategory, level, updatedAt: "", url: "" }) as TaskItem;

describe("statusHint", () => {
  it("offers Done when every child is done", () => {
    expect(statusHint(t("US", "inprogress", "standard"), [t("a", "done"), t("b", "done")])).toEqual({ target: "done", reason: "All 2 subtasks are done" });
    expect(statusHint(t("E", "todo", "epic"), [t("s", "done", "standard")])).toEqual({ target: "done", reason: "Its only issue is done" });
  });
  it("offers In Progress when a child has started and the parent is still To Do", () => {
    expect(statusHint(t("US", "todo", "standard"), [t("a", "inprogress"), t("b", "todo"), t("c", "todo")])).toEqual({ target: "inprogress", reason: "1 of 3 subtasks started" });
  });
  it("says nothing when the status fits, for subtasks, or without children", () => {
    expect(statusHint(t("US", "inprogress", "standard"), [t("a", "inprogress"), t("b", "done")])).toBeNull();
    expect(statusHint(t("US", "done", "standard"), [t("a", "done")])).toBeNull();
    expect(statusHint(t("US", "todo", "standard"), [t("a", "todo")])).toBeNull();
    expect(statusHint(t("S", "todo"), [t("a", "done")])).toBeNull();
    expect(statusHint(t("US", "todo", "standard"), [])).toBeNull();
  });
});

describe("transitionFor", () => {
  const tr = (id: string, toStatus: string, toCategory: JiraTransition["toCategory"], hasScreen = false): JiraTransition => ({ id, name: id, toStatus, toCategory, hasScreen });
  it("prefers the plainly named status without a screen", () => {
    const list = [tr("1", "Ready for QA", "done"), tr("2", "Done", "done", true), tr("3", "Closed", "done"), tr("4", "In Progress", "inprogress")];
    expect(transitionFor(list, "done")?.id).toBe("3");
    expect(transitionFor(list, "inprogress")?.id).toBe("4");
    expect(transitionFor([tr("9", "Done", "done", true)], "done")?.id).toBe("9");
    expect(transitionFor(list, "todo")).toBeUndefined();
  });
});
