import { describe, expect, it } from "vitest";
import { HEADER_GAP, isMouseWheel, nextTarget, parsePx, scrollTargetFor, wheelPixels, type TargetInput } from "./smoothScroll";

describe("isMouseWheel", () => {
  it("treats line and page deltas as a wheel", () => {
    expect(isMouseWheel({ deltaMode: 1, deltaX: 0, deltaY: 3 })).toBe(true);
    expect(isMouseWheel({ deltaMode: 2, deltaX: 0, deltaY: -1 })).toBe(true);
  });

  it("recognises notched wheels by their legacy 120 steps", () => {
    // Chromium / WebView2 on Windows: 100 px per notch, wheelDelta 120.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -120 })).toBe(true);
    // Scaled display: deltaY grows, the notch count does not.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 150, wheelDeltaY: -120 })).toBe(true);
    // macOS mouse with acceleration: small deltaY, still whole notches.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 4.000244140625, wheelDeltaY: -240 })).toBe(true);
  });

  it("leaves trackpads native", () => {
    // WebKit / Chromium on macOS: trackpad wheelDelta is exactly -3 × deltaY.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 40, wheelDeltaY: -120 })).toBe(false);
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 2, wheelDeltaY: -6 })).toBe(false);
    // Precision touchpad: arbitrary values.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 7.5, wheelDeltaY: -9 })).toBe(false);
    // Two-axis movement is a trackpad.
    expect(isMouseWheel({ deltaMode: 0, deltaX: 1, deltaY: 100, wheelDeltaY: -120 })).toBe(false);
  });

  it("falls back to step size without wheelDeltaY", () => {
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 100 })).toBe(true);
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: -57 })).toBe(true);
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 12 })).toBe(false);
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 63.5 })).toBe(false);
  });

  it("ignores events with no vertical delta", () => {
    expect(isMouseWheel({ deltaMode: 0, deltaX: 0, deltaY: 0 })).toBe(false);
  });
});

describe("wheelPixels", () => {
  it("converts lines and pages to pixels", () => {
    expect(wheelPixels({ deltaMode: 0, deltaY: 100 }, 800)).toBe(100);
    expect(wheelPixels({ deltaMode: 1, deltaY: 3 }, 800)).toBe(120);
    expect(wheelPixels({ deltaMode: 2, deltaY: -1 }, 800)).toBe(-720);
  });

  it("undoes the interface zoom like native scrolling", () => {
    expect(wheelPixels({ deltaMode: 0, deltaY: 100 }, 800, 1.25)).toBe(80);
    expect(wheelPixels({ deltaMode: 1, deltaY: 3 }, 800, 0.5)).toBe(240);
    // Pages are measured in the scroller's own pixels already.
    expect(wheelPixels({ deltaMode: 2, deltaY: 1 }, 800, 2)).toBe(720);
    expect(wheelPixels({ deltaMode: 0, deltaY: 100 }, 800, 0)).toBe(100);
  });
});

describe("nextTarget", () => {
  it("starts from the live position when nothing is gliding", () => {
    expect(nextTarget(200, null, 100, 1000)).toBe(300);
    expect(nextTarget(200, null, -100, 1000)).toBe(100);
  });

  it("accumulates steps in the same direction", () => {
    expect(nextTarget(230, 300, 100, 1000)).toBe(400);
    expect(nextTarget(170, 100, -100, 1000)).toBe(0);
  });

  it("restarts from the live position when the direction flips", () => {
    expect(nextTarget(250, 400, -100, 1000)).toBe(150);
  });

  it("clamps to the scroll range", () => {
    expect(nextTarget(950, 980, 100, 1000)).toBe(1000);
    expect(nextTarget(30, null, -100, 1000)).toBe(0);
    expect(nextTarget(0, null, 100, -5)).toBe(0);
  });
});

describe("scrollTargetFor", () => {
  const base: TargetInput = { scrollTop: 500, viewHeight: 800, max: 3000, offsetTop: 600, elHeight: 100, header: 96, block: "start" };

  it("lands just below the sticky header", () => {
    expect(scrollTargetFor(base)).toBe(500 + 600 - 96 - HEADER_GAP);
  });

  it("keeps a small gap when the header does not stick", () => {
    expect(scrollTargetFor({ ...base, header: 0 })).toBe(500 + 600 - HEADER_GAP);
  });

  it("centres in the area below the header", () => {
    // visible area 704 px below the header; element 100 px: 302 px above it.
    expect(scrollTargetFor({ ...base, block: "center" })).toBe(500 + 600 - 96 - 302);
  });

  it("starts an element too tall to centre", () => {
    expect(scrollTargetFor({ ...base, block: "center", elHeight: 900 })).toBe(scrollTargetFor({ ...base, elHeight: 900 }));
  });

  it("clamps to the scroll range", () => {
    expect(scrollTargetFor({ ...base, scrollTop: 0, offsetTop: 40 })).toBe(0);
    expect(scrollTargetFor({ ...base, offsetTop: 5000 })).toBe(3000);
  });
});

describe("parsePx", () => {
  it("reads px values", () => {
    expect(parsePx("96px")).toBe(96);
    expect(parsePx(" 110.5px")).toBe(110.5);
    expect(parsePx("")).toBeNull();
    expect(parsePx(null)).toBeNull();
  });
});
