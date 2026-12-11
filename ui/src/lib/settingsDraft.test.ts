import { describe, expect, it } from "vitest";
import { config } from "../mock/fixtures";
import { DRAFT_KEYS, changedKeys, formatBytes, patchOf, splitItems, splitPhrases, tabOf, toDraft } from "./settingsDraft";

describe("settings draft", () => {
  it("sends only changed keys", () => {
    const c = config();
    const draft = toDraft(c);
    expect(changedKeys(c, draft)).toEqual([]);
    draft["jira.baseUrl"] = "https://x.atlassian.net";
    draft["gitlab.groupIds"] = [...(c.gitlab.groupIds ?? []), "bb/new"];
    expect(patchOf(c, draft)).toEqual({ "jira.baseUrl": "https://x.atlassian.net", "gitlab.groupIds": [...c.gitlab.groupIds, "bb/new"] });
    // The draft is a copy: editing it leaves the config alone.
    (draft["deploy.branches"] as string[]).push("main");
    expect(c.deploy.branches).not.toContain("main");
  });

  it("groups keys by tab and splits lists", () => {
    expect([tabOf("jira.jql"), tabOf("gitlab.baseUrl"), tabOf("repos"), tabOf("agent.default"), tabOf("review.linearbBot"), tabOf("review.worktreeRoot"), tabOf("notify.agentDone"), tabOf("cache.ttlSeconds")]).toEqual([
      "jira",
      "gitlab",
      "repos",
      "agent",
      "linearb",
      "repos",
      "notify",
      "system",
    ]);
    expect(splitItems(" bb, bb/platform\n12 ,bb")).toEqual(["bb", "bb/platform", "12"]);
    expect(formatBytes(412_000_000)).toBe("412 MB");
    expect(formatBytes(512)).toBe("512 B");
  });
});

describe("splitPhrases", () => {
  it("keeps spaces inside a phrase and splits on commas and semicolons", () => {
    expect(splitPhrases(" Ready for test, UAT testing;ready for test ,, ")).toEqual(["Ready for test", "UAT testing"]);
  });
});

describe("ready for test statuses in the draft", () => {
  it("is a draft key under the Jira tab", () => {
    expect(DRAFT_KEYS).toContain("jira.readyForTestStatuses");
    expect(tabOf("jira.readyForTestStatuses")).toBe("jira");
  });
});
