import { describe, expect, it } from "vitest";
import { sprintReport } from "../mock/fixtures";
import { barTone, dayNumber, defaultDay, lowestFteDay, tableDays, taskReason, workDays } from "./sprint";

describe("sprint helpers", () => {
  it("picks work days, the day number and the weakest day", () => {
    const r = sprintReport();
    r.days[1].fte = 0.5;
    expect(workDays(r).every((d) => d.isWorkDay)).toBe(true);
    expect(dayNumber(r)).toBeGreaterThan(0);
    expect(lowestFteDay(r)?.date).toBe(r.days.filter((d) => d.isWorkDay && !d.isFuture && !d.isToday && d.fte !== null).sort((a, b) => a.fte! - b.fte!)[0].date);
    expect(defaultDay(r)).toBe(lowestFteDay(r)?.date);
    expect(tableDays(r).some((d) => d.isFuture)).toBe(false);
  });

  it("colors bars", () => {
    const r = sprintReport();
    const today = r.days.find((d) => d.isToday)!;
    expect(barTone(today)).toBe("today");
    expect(barTone({ ...today, isToday: false, fte: 0.5 })).toBe("low");
    expect(barTone({ ...today, isToday: false, fte: 1 })).toBe("ok");
    expect(barTone({ ...today, isToday: false, isFuture: true })).toBe("future");
  });

  it("explains each task", () => {
    const t = { issueKey: "A-1", issueTitle: "x", hours: 1, inSprint: true, pushed: false, branches: [], counted: false, url: "" };
    expect(taskReason(t)).toContain("with A-1 in the branch");
    expect(taskReason({ ...t, inSprint: false })).toContain("not in the active sprint");
    expect(taskReason({ ...t, pushed: true, counted: true, branches: ["feature/A-1"] })).toBe("Met: in sprint, pushed feature/A-1");
  });
});
