import { describe, expect, it } from "vitest";
import type { BoardState } from "../bindings/BoardState";
import type { TaskItem } from "../bindings/TaskItem";
import type { DeployComponent } from "../bindings/DeployComponent";
import { greeting, homeSideCard, homeStats, myDisplayName, reached, todayTasks } from "./Home";

const task = (key: string, extra: Partial<TaskItem>): TaskItem =>
  ({ key, title: key, status: "To Do", statusCategory: "todo", level: "subtask", updatedAt: "", url: "", source: "cloud", ...extra }) as TaskItem;

describe("home", () => {
  it("greets by the time of day", () => {
    expect(greeting(8)).toBe("Good morning");
    expect(greeting(12)).toBe("Good afternoon");
    expect(greeting(15)).toBe("Good afternoon");
    expect(greeting(20)).toBe("Good evening");
  });

  it("greets me by my GitLab account, not my full name", () => {
    const b = { mr: { data: { me: "tgioi", review: [{ author: { username: "lan", name: "Phạm Lan" }, reviewers: [{ username: "tgioi", name: "Trần  Giỏi" }] }], assigned: [], created: [] } } } as unknown as BoardState;
    expect(myDisplayName(b)).toBe("tgioi");
    const none = { mr: { data: { me: "gioitv", review: [], assigned: [], created: [] } } } as unknown as BoardState;
    expect(myDisplayName(none)).toBe("gioitv");
    expect(myDisplayName(null)).toBeUndefined();
  });

  it("lists overdue, then due today, then in progress; skips done and later work", () => {
    const issues = {
      A: task("A", { statusCategory: "inprogress" }),
      B: task("B", { dueDate: "2026-12-07" }),
      C: task("C", { dueDate: "2026-12-01" }),
      D: task("D", { dueDate: "2026-12-01", statusCategory: "done" }),
      E: task("E", { dueDate: "2026-12-20" }),
    };
    const b = { jira: { data: { issues, mine: ["A", "B", "C", "D", "E"], tree: [] } } } as unknown as BoardState;
    expect(todayTasks(b, "2026-12-07").map((t) => t.key)).toEqual(["C", "B", "A"]);
  });
});

describe("home side card", () => {
  it("Jira only lists what is ready for test; otherwise what is waiting on you", () => {
    expect(homeSideCard("jira")).toBe("ready");
    expect(homeSideCard("git")).toBe("waiting");
    expect(homeSideCard(null)).toBe("waiting");
  });
});

describe("recent deploys", () => {
  const stage = (name: string, status: string) => ({ name, status, jobs: [] });
  it("shows the environment a tag is going to, not the build stage", () => {
    const c = (stages: ReturnType<typeof stage>[]) => ({ name: "x", stages }) as unknown as DeployComponent;
    expect(reached(c([stage("build", "success"), stage("dev", "running"), stage("uat", "created")]))).toEqual({ env: "dev", failed: false, running: true });
    expect(reached(c([stage("build", "success"), stage("dev", "success"), stage("uat", "success"), stage("prod", "manual")]))).toEqual({ env: "uat", failed: false, running: false });
    expect(reached(c([stage("build", "success"), stage("dev", "failed")]))).toEqual({ env: "dev", failed: true, running: false });
    expect(reached(c([stage("build", "success"), stage("staging", "success"), stage("production", "success")])).env).toBe("prod");
  });
});

describe("homeStats", () => {
  it("dev: the four stats as before", () => {
    expect(homeStats(null)).toEqual(["due", "logged", "reviews", "fte"]);
  });
  it("jira only: ready for test and sprint hours instead of MRs and FTE", () => {
    expect(homeStats("jira")).toEqual(["due", "logged", "ready", "sprintHours"]);
  });
  it("gitlab only: MR, deploy and LinearB numbers", () => {
    expect(homeStats("git")).toEqual(["reviews", "deploys", "linearb", "myMrs"]);
    expect(homeStats("git", "github")).toEqual(["reviews", "myMrs"]);
    expect(homeStats(null, "github")).toEqual(["due", "logged", "reviews", "ready"]);
  });
});
