import { describe, expect, it } from "vitest";
import { isMacPlatform, shortcut } from "./keys";

describe("shortcut labels", () => {
  it("uses ⌘ on macOS and Ctrl elsewhere", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Win32")).toBe(false);
    expect(shortcut("K", true)).toBe("⌘K");
    expect(shortcut("K", false)).toBe("Ctrl K");
  });
});
