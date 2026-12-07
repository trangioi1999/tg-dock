import { describe, expect, it } from "vitest";
import { formatHours, relativeTime, shortDate, weekdayLong, weekdayShort } from "./format";

describe("format", () => {
  const now = Date.parse("2026-10-28T10:00:00Z");
  const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

  it("formats relative times in Vietnamese", () => {
    expect(relativeTime(ago(20), now)).toBe("vừa xong");
    expect(relativeTime(ago(5 * 60), now)).toBe("5 phút trước");
    expect(relativeTime(ago(3 * 3600), now)).toBe("3 giờ trước");
    expect(relativeTime(ago(30 * 3600), now)).toBe("hôm qua");
    expect(relativeTime(ago(5 * 86400), now)).toBe("5 ngày trước");
    expect(relativeTime(ago(40 * 86400), now)).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(relativeTime(undefined, now)).toBe("");
    expect(relativeTime("nope", now)).toBe("");
  });

  it("formats hours with a decimal comma", () => {
    expect(formatHours(7.5)).toBe("7,5h");
    expect(formatHours(8)).toBe("8h");
    expect(formatHours(0.875)).toBe("0,88h");
  });

  it("formats dates and weekdays", () => {
    expect(shortDate("2026-10-05")).toBe("05/10");
    expect(weekdayShort(1)).toBe("T2");
    expect(weekdayShort(7)).toBe("CN");
    expect(weekdayLong(3)).toBe("Thứ Tư");
  });
});
