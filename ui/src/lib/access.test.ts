import { describe, expect, it } from "vitest";
import type { Screen } from "../store";
import { notificationsShown, only, screenAllowed, sourceAllowed } from "./access";

const J = { jira: true, gitlab: false };
const G = { jira: false, gitlab: true };
const B = { jira: true, gitlab: true };
const N = { jira: false, gitlab: false };

describe("access", () => {
  it("jira only hides gitlab screens", () => {
    expect((["home", "tasks", "sprint", "releases", "settings", "onboarding"] as Screen[]).every((s) => screenAllowed(s, J))).toBe(true);
    expect((["mr", "deploy", "crs", "review"] as Screen[]).some((s) => screenAllowed(s, J))).toBe(false);
  });
  it("gitlab only hides jira screens", () => {
    expect((["tasks", "sprint", "releases"] as Screen[]).some((s) => screenAllowed(s, G))).toBe(false);
    expect(screenAllowed("mr", G) && screenAllowed("home", G) && screenAllowed("settings", G)).toBe(true);
  });
  it("nothing set up or both: everything shows", () => {
    for (const s of ["tasks", "mr", "deploy", "review", "releases", "crs"] as Screen[]) expect(screenAllowed(s, N) && screenAllowed(s, B)).toBe(true);
  });
  it("sources follow setup", () => {
    expect(sourceAllowed("sprint", J) && sourceAllowed("jira", J)).toBe(true);
    expect(sourceAllowed("mr", J) || sourceAllowed("cr", J) || sourceAllowed("deploy", J) || sourceAllowed("linearb", J) || sourceAllowed("gitlab", J)).toBe(false);
    expect(sourceAllowed("jira", G) || sourceAllowed("sprint", G)).toBe(false);
    expect(sourceAllowed("mr", N) && sourceAllowed("sprint", N)).toBe(true);
  });
  it("only names the single tool set up", () => {
    expect(only(J)).toBe("jira");
    expect(only(G)).toBe("gitlab");
    expect(only(B)).toBe(null);
    expect(only(N)).toBe(null);
  });
  it("notifications (MRs, deploys, LinearB, agent) need GitLab: no bell with Jira only", () => {
    expect(notificationsShown(J)).toBe(false);
    expect(notificationsShown(G) && notificationsShown(B) && notificationsShown(N)).toBe(true);
  });
});
