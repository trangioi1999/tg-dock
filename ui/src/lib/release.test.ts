import { describe, expect, it } from "vitest";
import type { CrItem } from "../bindings/CrItem";
import type { ReleaseIssue } from "../bindings/ReleaseIssue";
import type { ReleaseVersion } from "../bindings/ReleaseVersion";
import { beyondHistory, codeOf, daysUntil, defaultVersion, dmy, filterVersions, groupIssues, isMineIssue, isMismatch } from "./release";

const issue = (key: string, status: string, cat: ReleaseIssue["statusCategory"], extra: Partial<ReleaseIssue> = {}): ReleaseIssue => ({
  key: `BB-${key}`,
  summary: key,
  issueType: "Epic",
  status,
  statusCategory: cat,
  url: "",
  ...extra,
});

// Release 12/2026 of BB, as given in the spec.
const DEC: ReleaseIssue[] = [
  issue("1604", "New", "todo"),
  issue("1202", "Developing", "inprogress"),
  issue("1489", "SIT testing", "inprogress"),
  issue("1445", "Production Ready", "done"),
  issue("1541", "Production Ready", "done"),
  issue("855", "Pilot Testing", "done"),
  ...["801", "945", "956", "990", "1001", "1225", "1236", "1254", "1267", "1422", "1493", "1542", "1588", "1630", "1633", "1639", "1645"].map((k) => issue(k, "UAT testing", "done")),
];

const cr = (key: string, stage: CrItem["stage"], authors: string[] = []): CrItem =>
  ({ key, stage, repos: [], workSprints: [], updatedAt: "", authors }) as unknown as CrItem;

describe("groupIssues", () => {
  it("groups release 12/2026 like the spec", () => {
    const g = groupIssues(DEC);
    expect(g.map((x) => [x.id, x.issues.length])).toEqual([
      ["todo", 3],
      ["Production Ready", 2],
      ["Pilot Testing", 1],
      ["UAT testing", 17],
    ]);
    expect(g[0].issues.map((i) => i.key)).toEqual(["BB-1604", "BB-1202", "BB-1489"]);
  });

  it("puts unknown done statuses after the known ones, by name", () => {
    const g = groupIssues([issue("1", "Closed", "done"), issue("2", "UAT testing", "done"), issue("3", "Accepted", "done")]);
    expect(g.map((x) => x.id)).toEqual(["UAT testing", "Accepted", "Closed"]);
  });
});

describe("code and mismatch", () => {
  const crs = new Map([
    ["BB-1445", cr("BB-1445", "released")],
    ["BB-1541", cr("BB-1541", "releaseOpen")],
    ["BB-50", cr("BB-50", "inDevelop", ["gioitv"])],
  ]);
  it("finds the CR by key, or by the parent epic", () => {
    expect(codeOf(DEC[3], crs).stage).toBe("released");
    expect(codeOf(issue("9", "UAT testing", "done", { parentKey: "BB-50", issueType: "Story" }), crs).stage).toBe("inDevelop");
    expect(codeOf(DEC[0], crs).stage).toBe("none");
    expect(codeOf(DEC[0], undefined).stage).toBe("unknown");
  });
  it("flags done-on-Jira issues whose code is not released, but never unknown code", () => {
    expect(isMismatch(DEC[3], codeOf(DEC[3], crs))).toBe(false);
    expect(isMismatch(DEC[4], codeOf(DEC[4], crs))).toBe(true);
    expect(isMismatch(DEC[6], codeOf(DEC[6], crs))).toBe(true); // no cr/ branch
    expect(isMismatch(DEC[1], codeOf(DEC[1], crs))).toBe(false); // not done on Jira: not a mismatch
    expect(isMismatch(DEC[4], codeOf(DEC[4], undefined))).toBe(false);
  });
  it("mine: assigned to me, or my CR", () => {
    const me = { id: "acc-1", name: "Me" };
    const mine = issue("1", "New", "todo", { assignee: { id: "acc-1", name: "Me" } });
    expect(isMineIssue(mine, me, { stage: "none" }, () => false)).toBe(true);
    const viaCr = issue("50", "UAT testing", "done");
    expect(isMineIssue(viaCr, me, codeOf(viaCr, crs), (c) => c.authors.includes("gioitv"))).toBe(true);
    expect(isMineIssue(DEC[3], me, codeOf(DEC[3], crs), (c) => c.authors.includes("gioitv"))).toBe(false);
  });
});

describe("versions", () => {
  const v = (id: string, name: string, released: boolean, releaseDate?: string): ReleaseVersion => ({ id, name, released, archived: false, overdue: false, releaseDate, url: "" });
  const list = [v("1", "Tháng 01/2027", false, "2027-01-08"), v("2", "Tháng 12/2026", false, "2026-12-04"), v("3", "Tháng 11/2026", true, "2026-11-06")];
  const today = new Date(2026, 11, 10);
  it("counts days and formats dates", () => {
    expect(daysUntil("2026-12-04", today)).toBe(-6);
    expect(daysUntil("2027-01-08", today)).toBe(29);
    expect(dmy("2026-12-04")).toBe("04/12/2026");
    expect(dmy(undefined)).toBe("—");
  });
  it("opens the overdue release first, then the next one", () => {
    expect(defaultVersion(list, today)?.id).toBe("2");
    expect(defaultVersion([list[0], list[2]], today)?.id).toBe("1");
    expect(defaultVersion([list[2]], today)?.id).toBe("3");
  });
  it("does not judge code for releases older than the CR history", () => {
    const old = v("4", "Tháng 07/2026", true, "2026-07-01");
    expect(beyondHistory(old, today, 90)).toBe(true);
    expect(beyondHistory(list[2], today, 90)).toBe(false);
    expect(beyondHistory(v("5", "No date", false), today, 90)).toBe(false);
    const i = issue("9999", "UAT testing", "done");
    expect(codeOf(i, new Map(), true).stage).toBe("unknown");
    expect(isMismatch(i, codeOf(i, new Map(), true))).toBe(false);
    expect(codeOf(i, new Map(), false).stage).toBe("none");
  });
  it("filters by state and text", () => {
    expect(filterVersions(list, "open", "").map((x) => x.id)).toEqual(["1", "2"]);
    expect(filterVersions(list, "released", "").map((x) => x.id)).toEqual(["3"]);
    expect(filterVersions(list, "all", "12/2026").map((x) => x.id)).toEqual(["2"]);
  });
});
