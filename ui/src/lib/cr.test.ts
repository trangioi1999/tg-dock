import { describe, expect, it } from "vitest";
import { baseCrData as crData } from "../mock/fixtures";
import { applyCrFilter, filterCounts, releaseSprints, waitingSprints } from "./cr";

describe("CR helpers", () => {
  const { items, sprints } = crData();
  const past = sprints.filter((s) => s.state !== "future").map((s) => s.name);

  it("counts and filters by stage, text and release sprint", () => {
    expect(filterCounts(items)).toEqual({ all: 4, building: 1, develop: 1, release: 1, released: 1 });
    expect(applyCrFilter(items, "all", "inventory", undefined).map((c) => c.key)).toEqual(["BB-120", "BB-131"]);
    expect(applyCrFilter(items, "all", "", "Sprint 43").map((c) => c.key)).toEqual(["PAY-350"]);
    expect(applyCrFilter(items, "released", "release/2.3", undefined).map((c) => c.key)).toEqual(["PAY-350"]);
  });

  it("lists release sprints and how long a CR has waited since develop", () => {
    expect(releaseSprints(items)).toEqual(["Sprint 43"]);
    expect(waitingSprints(items.find((c) => c.key === "BB-120")!, past)).toBe(2);
    expect(waitingSprints(items.find((c) => c.key === "PAY-350")!, past)).toBeUndefined();
  });
});

describe("isMine", () => {
  const cr = (key: string, authors: string[]) => ({ key, authors }) as unknown as import("../bindings/CrItem").CrItem;
  it("counts my MRs and epics above my Jira tasks", async () => {
    const { isMine, myEpicKeys } = await import("./cr");
    const jira = {
      mine: ["T-3"],
      issues: { "T-3": { key: "T-3", level: "subtask", parentKey: "T-2" }, "T-2": { key: "T-2", level: "standard", parentKey: "E-1" }, "E-1": { key: "E-1", level: "epic" } },
    } as unknown as import("../bindings/JiraData").JiraData;
    const epics = myEpicKeys(jira);
    expect([...epics]).toEqual(["E-1"]);
    expect(isMine(cr("E-1", []), "me", epics)).toBe(true);
    expect(isMine(cr("E-9", ["me"]), "me", epics)).toBe(true);
    expect(isMine(cr("E-9", ["an"]), "me", epics)).toBe(false);
    expect(isMine(cr("E-9", ["me"]), undefined, new Set())).toBe(false);
  });
});
