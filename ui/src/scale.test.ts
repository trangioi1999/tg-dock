import { describe, expect, it } from "vitest";
import { autoScale } from "./scale";

describe("autoScale", () => {
  it("is 100% at the design size and on a 24-inch screen", () => {
    expect(autoScale(1440, 1000)).toBe(1);
    expect(autoScale(1920, 1000)).toBe(1);
  });
  it("grows on big screens until the height runs out", () => {
    expect(autoScale(2560, 1380)).toBe(1.38);
    expect(autoScale(3840, 2100)).toBe(2);
    expect(autoScale(3840, 2050)).toBe(2);
  });
  it("shrinks narrow windows by width only, not below 85%", () => {
    expect(autoScale(1280, 1000)).toBe(0.89);
    expect(autoScale(1440, 800)).toBe(1);
    expect(autoScale(1000, 700)).toBe(0.85);
  });
});
