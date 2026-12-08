import { describe, expect, it } from "vitest";
import { formatDuration, jiraStarted, parseDuration, restOfDay } from "./worklog";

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
