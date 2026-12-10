import { describe, expect, it } from "vitest";
import { asksForTimeSpent, between, breaksAcross, endTime, workStart, formatDuration, jiraStarted, nextStart, parseDuration, restOfDay, worklogNotOnScreen } from "./worklog";

describe("parseDuration", () => {
  it("reads hours and minutes the way people type them", () => {
    expect(parseDuration("2h")).toBe(7200);
    expect(parseDuration("1h 30m")).toBe(5400);
    expect(parseDuration("1h30")).toBe(5400);
    expect(parseDuration("90m")).toBe(5400);
    expect(parseDuration("1.5")).toBe(5400);
    expect(parseDuration("1,5h")).toBe(5400);
    expect(parseDuration("45 phút")).toBe(2700);
    expect(parseDuration("2 giờ")).toBe(7200);
  });
  it("refuses what it cannot read", () => {
    for (const t of ["", "abc", "0", "0h", "h", "1x"]) expect(parseDuration(t)).toBeNull();
  });
});

describe("worklog helpers", () => {
  it("formats durations", () => {
    expect(formatDuration(5400)).toBe("1h 30m");
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(1800)).toBe("30m");
  });
  it("builds Jira's start time with the UTC offset", () => {
    expect(jiraStarted("2026-12-08", "09:00", 420)).toBe("2026-12-08T09:00:00.000+0700");
    expect(jiraStarted("2026-12-08", "13:30", -330)).toBe("2026-12-08T13:30:00.000-0530");
  });
  it("offers the rest of the day in quarter hours", () => {
    expect(restOfDay(5.5, 8)).toBe(9000);
    expect(restOfDay(7.9, 8)).toBeNull();
    expect(restOfDay(0, 8)).toBe(28800);
  });
});

describe("from / to", () => {
  it("turns a start and a duration into an end, and back", () => {
    expect(endTime("08:00", 4 * 3600)).toBe("12:00");
    expect(endTime("13:30", 5400)).toBe("15:00");
    expect(endTime("22:00", 3 * 3600)).toBeNull();
    // Lunch 12:00–13:00 is not work.
    expect(endTime("08:00", 8 * 3600)).toBe("17:00");
    expect(endTime("10:00", 4 * 3600)).toBe("15:00");
    expect(endTime("13:00", 4 * 3600)).toBe("17:00");
    expect(endTime("12:30", 3600)).toBe("14:00");
    expect(endTime("17:00", 2 * 3600)).toBe("19:00");
    expect(between("08:00", "17:00")).toBe(8 * 3600);
    expect(between("10:00", "15:00")).toBe(4 * 3600);
    expect(between("12:00", "13:00")).toBeNull();
    expect(breaksAcross("10:00", "15:00")).toEqual(["12:00–13:00"]);
    expect(breaksAcross("08:00", "12:00")).toEqual([]);
    expect(workStart("12:15")).toBe("13:00");
    expect(workStart("09:00")).toBe("09:00");
    expect(between("08:00", "12:00")).toBe(4 * 3600);
    expect(between("12:00", "08:00")).toBeNull();
    expect(between("8:00", "12:00")).toBeNull();
  });
  it("starts after the day's last worklog", () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m).toISOString();
    expect(nextStart([{ startedAt: at(8), hours: 4 }, { startedAt: at(13), hours: 1.5 }])).toBe("14:30");
    expect(nextStart([{ startedAt: at(9, 2), hours: 2.5 }])).toBe("11:30");
    expect(nextStart([])).toBe("08:00");
    // A morning ending at 12:00 goes on after lunch; 8h from 08:00 ends at 17:00.
    expect(nextStart([{ startedAt: at(8), hours: 4 }])).toBe("13:00");
    expect(nextStart([{ startedAt: at(8), hours: 8 }])).toBe("17:00");
  });
});

describe("Jira's answers to a status change", () => {
  it("knows when the screen wants the time spent", () => {
    expect(asksForTimeSpent("Jira trả về lỗi 400. Chi tiết: Time Spent is required.")).toBe(true);
    expect(asksForTimeSpent("Jira trả về lỗi 400. Chi tiết: You must log work before resolving.")).toBe(true);
    expect(asksForTimeSpent("Jira trả về lỗi 400. Chi tiết: Resolution is required.")).toBe(false);
  });
  it("knows when a worklog can't ride along", () => {
    expect(worklogNotOnScreen("Field 'worklog' cannot be set. It is not on the appropriate screen, or unknown.")).toBe(true);
    expect(worklogNotOnScreen("Time Spent is required")).toBe(false);
  });
});
