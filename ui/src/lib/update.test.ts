import { describe, expect, it } from "vitest";
import type { ReviewRun } from "../bindings/ReviewRun";
import type { UpdateStatus } from "../bindings/UpdateStatus";
import { bannerShown, busyRuns, cleanNotes, progressPercent, updateLine } from "./update";

const base: UpdateStatus = { enabled: true, phase: "available", current: "1.2.1", available: { version: "1.3.0" }, downloaded: 0 };

describe("update banner", () => {
  it("shows a new version until the user puts that version off", () => {
    expect(bannerShown(base, null)).toBe(true);
    expect(bannerShown(base, "1.3.0")).toBe(false);
    expect(bannerShown(base, "1.2.9")).toBe(true);
  });

  it("stays while it downloads or failed, and never without an update", () => {
    expect(bannerShown({ ...base, phase: "downloading" }, "1.3.0")).toBe(true);
    expect(bannerShown({ ...base, phase: "error", error: "x" }, "1.3.0")).toBe(true);
    expect(bannerShown({ ...base, phase: "checking" }, null)).toBe(true);
    expect(bannerShown({ ...base, phase: "upToDate", available: undefined }, null)).toBe(false);
    expect(bannerShown({ ...base, enabled: false }, null)).toBe(false);
    expect(bannerShown(null, null)).toBe(false);
  });

  it("counts the download", () => {
    expect(progressPercent({ ...base, downloaded: 50, total: 200 })).toBe(25);
    expect(progressPercent({ ...base, downloaded: 50 })).toBeNull();
    expect(updateLine({ ...base, phase: "downloading", downloaded: 3 * 1_048_576 })).toBe("Downloading 1.3.0… 3.0 MB");
    expect(updateLine({ ...base, phase: "downloading", downloaded: 1, total: 4 })).toBe("Downloading 1.3.0… 25%");
  });

  it("says where things stand", () => {
    expect(updateLine({ ...base, phase: "upToDate", available: undefined })).toBe("TG Dock 1.2.1 is the latest version.");
    expect(updateLine({ ...base, phase: "error", error: "Could not reach GitHub." })).toBe("Could not reach GitHub.");
    expect(updateLine({ ...base, enabled: false, phase: "idle" })).toBe("This build does not update itself.");
  });

  it("drops the heading that repeats the version", () => {
    expect(cleanNotes("## 1.3.0\n\n- Faster\n## Fixes\n- Bug", "1.3.0")).toBe("- Faster\n## Fixes\n- Bug");
    expect(cleanNotes(undefined, "1.3.0")).toBe("");
  });

  it("finds AI runs a restart would stop", () => {
    const runs = ["coding", "awaiting_approval", "pushing", "done"].map((status) => ({ id: status, status }) as ReviewRun);
    expect(busyRuns(runs).map((r) => r.id)).toEqual(["coding", "pushing"]);
  });
});
