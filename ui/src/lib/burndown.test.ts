import { describe, expect, it } from "vitest";
import type { BurndownIssue } from "../bindings/BurndownIssue";
import type { SprintDay } from "../bindings/SprintDay";
import type { SprintReport } from "../bindings/SprintReport";
import { burndown, hasEstimates, hasPoints, ticks } from "./burndown";

// Mon 07/12 – Fri 11/12, today Wed 09/12, with a weekend before the start.
const DATES = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
const day = (date: string, i: number): SprintDay => {
  const weekday = ((i + 5) % 7) + 1;
  return { date, weekday, isWorkDay: weekday <= 5, isToday: date === "2026-12-09", isFuture: date > "2026-12-09", hours: 0, fte: null, status: "future", shortBy: 0, entries: [], tasks: [] };
};
const issue = (key: string, extra: Partial<BurndownIssue> = {}): BurndownIssue => ({ key, summary: key, status: "To Do", mine: false, url: "", ...extra });
const report = (issues: BurndownIssue[]): SprintReport => ({
  issues: [],
  sprint: { id: 1, name: "S", startDate: "2026-12-05", endDate: "2026-12-11", boardId: 1 },
  hoursPerDay: 8,
  days: DATES.map(day),
  totals: {} as SprintReport["totals"],
  fteFormula: "",
  fteAvailable: true,
  burndown: issues,
});

describe("burndown", () => {
  const r = report([
    issue("A", { doneOn: "2026-12-06", estimateHours: 4 }), // done on the weekend: counts on Monday
    issue("B", { doneOn: "2026-12-08", mine: true, estimateHours: 8 }),
    issue("C", { mine: true }),
    issue("D"),
    issue("E", { addedOn: "2026-12-08", estimateHours: 2 }),
  ]);

  it("counts what is left at the end of each work day", () => {
    const b = burndown(r, { mine: false, unit: "issues" });
    expect(b.points.map((p) => p.label)).toEqual(["Start", "Mon 07/12", "Tue 08/12", "Wed 09/12", "Thu 10/12", "Fri 11/12"]);
    expect(b.points.map((p) => p.remaining)).toEqual([4, 3, 3, 3, null, null]);
    expect(b.points.map((p) => p.ideal)).toEqual([4, 3.2, 2.4, 1.6, 0.8, 0]);
    expect(b.points[1].done.map((i) => i.key)).toEqual(["A"]);
    expect(b.points[2].added.map((i) => i.key)).toEqual(["E"]);
    expect(b).toMatchObject({ start: 4, scope: 5, remaining: 3, done: 2, gap: 1.4, workDaysLeft: 3, issues: 5 });
  });

  it("filters to my issues and weighs by estimate", () => {
    expect(burndown(r, { mine: true, unit: "issues" }).points.map((p) => p.remaining)).toEqual([2, 2, 1, 1, null, null]);
    const h = burndown(r, { mine: false, unit: "hours" });
    expect(h.start).toBe(12);
    expect(h.points.map((p) => p.remaining)).toEqual([12, 8, 2, 2, null, null]);
    expect(h.estimated).toBe(3);
    expect(hasEstimates(r.burndown)).toBe(true);
    expect(hasEstimates([issue("X")])).toBe(false);
  });

  it("picks round axis ticks", () => {
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(23)).toEqual([0, 10, 20, 30]);
    expect(ticks(14)).toEqual([0, 5, 10, 15]);
    expect(ticks(0)).toEqual([0, 1]);
  });
});

describe("story points", () => {
  const r = { ...report([issue("A", { doneOn: "2026-12-07", points: 3 }), issue("B", { points: 5, mine: true }), issue("C", { addedOn: "2026-12-08", doneOn: "2026-12-09", points: 2 }), issue("D")]), pointsField: "Story Points" };
  it("burns points and totals them", () => {
    const b = burndown(r, { mine: false, unit: "points" });
    expect(b.points.map((p) => p.remaining)).toEqual([8, 5, 7, 5, null, null]);
    expect(b.burned).toEqual({ done: 5, total: 10 });
    expect(b.estimated).toBe(3);
    expect(burndown(r, { mine: true, unit: "issues" }).burned).toEqual({ done: 0, total: 5 });
  });
  it("needs the board's point field", () => {
    expect(hasPoints(r)).toBe(true);
    expect(hasPoints({ ...r, pointsField: undefined })).toBe(false);
    expect(burndown({ ...r, pointsField: undefined }, { mine: false, unit: "issues" }).burned).toBeNull();
  });
});
