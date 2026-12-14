import { describe, expect, it } from "vitest";
import type { Screen } from "../store";
import { mrLabel, notificationsShown, only, screenAllowed, sourceAllowed } from "./access";

const J = { jira: true, gitlab: false, github: false };
const G = { jira: false, gitlab: true, github: false };
const H = { jira: false, gitlab: false, github: true };
const B = { jira: true, gitlab: true, github: false };
const JH = { jira: true, gitlab: false, github: true };
const N = { jira: false, gitlab: false, github: false };

describe("access", () => {
  it("jira only hides git screens", () => {
    expect((["home", "tasks", "sprint", "releases", "settings", "onboarding"] as Screen[]).every((s) => screenAllowed(s, J))).toBe(true);
    expect((["mr", "deploy", "crs", "review"] as Screen[]).some((s) => screenAllowed(s, J))).toBe(false);
  });
  it("without Jira, Tasks, Sprint and Releases are hidden", () => {
    for (const setup of [G, H, N]) expect((["tasks", "sprint", "releases"] as Screen[]).some((s) => screenAllowed(s, setup))).toBe(false);
    expect(screenAllowed("mr", G) && screenAllowed("home", G) && screenAllowed("settings", G)).toBe(true);
  });
  it("GitHub shows pull requests only; deploy, CRs and LinearB stay on GitLab", () => {
    expect(screenAllowed("mr", H) && screenAllowed("mr", JH)).toBe(true);
    expect((["deploy", "crs", "review"] as Screen[]).some((s) => screenAllowed(s, H))).toBe(false);
    expect(sourceAllowed("mr", H)).toBe(true);
    expect(sourceAllowed("gitlab", H) || sourceAllowed("deploy", H) || sourceAllowed("cr", H) || sourceAllowed("linearb", H)).toBe(false);
  });
  it("nothing set up: only Home and Settings; both set up: everything", () => {
    for (const s of ["tasks", "mr", "deploy", "review", "releases", "crs"] as Screen[]) {
      expect(screenAllowed(s, N)).toBe(false);
      expect(screenAllowed(s, B)).toBe(true);
    }
    expect(screenAllowed("home", N) && screenAllowed("settings", N)).toBe(true);
  });
  it("sources follow setup; with nothing set up they all show their 'not set up' state", () => {
    expect(sourceAllowed("sprint", J) && sourceAllowed("jira", J)).toBe(true);
    expect(sourceAllowed("mr", J) || sourceAllowed("cr", J) || sourceAllowed("deploy", J) || sourceAllowed("linearb", J) || sourceAllowed("gitlab", J)).toBe(false);
    expect(sourceAllowed("jira", G) || sourceAllowed("sprint", G)).toBe(false);
    expect(sourceAllowed("mr", N) && sourceAllowed("sprint", N)).toBe(true);
  });
  it("only names the single kind of tool set up", () => {
    expect(only(J)).toBe("jira");
    expect(only(G)).toBe("git");
    expect(only(H)).toBe("git");
    expect(only(B)).toBe(null);
    expect(only(JH)).toBe(null);
    expect(only(N)).toBe(null);
  });
  it("notifications (MRs, deploys, LinearB, agent) need a git host: no bell with Jira only", () => {
    expect(notificationsShown(J)).toBe(false);
    expect(notificationsShown(G) && notificationsShown(H) && notificationsShown(B) && notificationsShown(N)).toBe(true);
  });
  it("the merge request screen is called after the host", () => {
    expect(mrLabel("github")).toBe("Pull requests");
    expect(mrLabel("gitlab")).toBe("Merge requests");
    expect(mrLabel(undefined)).toBe("Merge requests");
  });
});
