import { describe, expect, it } from "vitest";
import { resolveNavigate } from "./nav";

describe("resolveNavigate", () => {
  it("maps screens and focus ids", () => {
    expect(resolveNavigate({ screen: "review", params: { focus: "run:abc" } })).toEqual({ screen: "review", focus: { kind: "review", id: "run:abc" } });
    expect(resolveNavigate({ screen: "tasks", params: { focus: "PAY-1" } })).toEqual({ screen: "tasks", focus: { kind: "task", id: "PAY-1" } });
    expect(resolveNavigate({ screen: "settings", params: { focus: "x" } })).toEqual({ screen: "settings" });
    expect(resolveNavigate({ screen: "mr" })).toEqual({ screen: "mr" });
    expect(resolveNavigate({ screen: "nope" })).toBeNull();
  });
});
