import { describe, expect, it } from "vitest";
import type { IssueDates } from "../bindings/IssueDates";
import { addWorkDays, datesToSend, endOfWeek, initialDates, rangeError, startsWork } from "./startDates";

const dates = (start: string | null, end: string | null, endId = "customfield_10300"): IssueDates => ({
  start: { id: "customfield_10015", name: "Start date", value: start },
  end: { id: endId, name: endId === "duedate" ? "Due date" : "End date", value: end },
});

describe("startsWork", () => {
  it("is only To Do → In Progress", () => {
    expect(startsWork({ statusCategory: "todo" }, { toCategory: "inprogress" })).toBe(true);
    expect(startsWork({ statusCategory: "todo" }, { toCategory: "done" })).toBe(false);
    expect(startsWork({ statusCategory: "inprogress" }, { toCategory: "inprogress" })).toBe(false);
  });
});

describe("working days", () => {
  it("skips the weekend", () => {
    expect(addWorkDays("2026-12-15", 1)).toBe("2026-12-16"); // Tue → Wed
    expect(addWorkDays("2026-12-18", 1)).toBe("2026-12-21"); // Fri → Mon
    expect(addWorkDays("2026-12-17", 3)).toBe("2026-12-22"); // Thu → Tue
  });
  it("ends the week on Friday", () => {
    expect(endOfWeek("2026-12-15")).toBe("2026-12-18");
    expect(endOfWeek("2026-12-18")).toBe("2026-12-18");
    expect(endOfWeek("2026-12-19")).toBe("2026-12-25"); // Sat → next Fri
    expect(endOfWeek("2026-12-20")).toBe("2026-12-25"); // Sun → next Fri
  });
});

describe("initialDates", () => {
  it("keeps what Jira holds, else today and the due date", () => {
    expect(initialDates(dates("2026-12-01", "2026-12-05"), { dueDate: "2026-12-30" }, "2026-12-15")).toEqual({ start: "2026-12-01", end: "2026-12-05" });
    expect(initialDates(dates(null, null, "duedate"), { dueDate: "2026-12-30" }, "2026-12-15")).toEqual({ start: "2026-12-15", end: "2026-12-30" });
    expect(initialDates(dates(null, null), { dueDate: "2026-12-30" }, "2026-12-15")).toEqual({ start: "2026-12-15", end: "" });
  });
});

describe("datesToSend", () => {
  it("sends only what changed", () => {
    expect(datesToSend(dates("2026-12-15", null), "2026-12-15", "2026-12-18")).toEqual([{ field: "customfield_10300", value: "2026-12-18" }]);
    expect(datesToSend(dates("2026-12-15", "2026-12-18"), "2026-12-15", "2026-12-18")).toEqual([]);
  });
  it("clears an emptied date and skips missing fields", () => {
    expect(datesToSend(dates("2026-12-15", "2026-12-18"), "2026-12-15", "")).toEqual([{ field: "customfield_10300", value: null }]);
    expect(datesToSend({ start: null, end: null }, "2026-12-15", "2026-12-18")).toEqual([]);
  });
  it("rejects an end before the start", () => {
    expect(rangeError("2026-12-15", "2026-12-14")).toMatch(/before/);
    expect(rangeError("2026-12-15", "")).toBeNull();
  });
});
