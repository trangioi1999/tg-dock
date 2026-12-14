import { describe, expect, it } from "vitest";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import { afterImport, importLanding, componentRows, flowFor, defaultComponentPicks, defaultPicks, guessHost, mergeFound, nameFromPrefix, prefixLabel, remoteHost, sharedPrefix, suggestGithub, suggestGitlab, uniqueProjects } from "./setup";

const repo = (path: string, remote: string | undefined, project: string | undefined, known = false): RepoCandidate => ({ path, remote, project, known });

describe("remoteHost", () => {
  it("reads scp-style, ssh and https remotes", () => {
    expect(remoteHost("git@gitlab.acme.vn:bb/pay.git")).toBe("gitlab.acme.vn");
    expect(remoteHost("ssh://git@GitLab.acme.vn:2222/bb/pay.git")).toBe("gitlab.acme.vn");
    expect(remoteHost("https://oauth2:x@gitlab.acme.vn/bb/pay.git")).toBe("gitlab.acme.vn");
    expect(remoteHost("/srv/git/pay.git")).toBeNull();
    expect(remoteHost(undefined)).toBeNull();
  });
});

describe("setup from scanned repos", () => {
  const found = [
    repo("~/c/pay", "git@gl.acme.vn:bb/payment/pay.git", "bb/payment/pay"),
    repo("~/c/inv", "git@gl.acme.vn:bb/inv.git", "bb/inv"),
    repo("~/c/web", "https://gl.acme.vn/fe/web.git", "fe/web"),
    repo("~/c/dot", "git@github.com:me/dotfiles.git", "me/dotfiles"),
    repo("~/c/notes", undefined, undefined),
  ];

  it("suggests the main host and, per top-level group, the deepest group its repos share", () => {
    expect(suggestGitlab(found)).toEqual({ baseUrl: "https://gl.acme.vn", groups: ["bb", "fe"] });
    // All repos sit in one subgroup: suggest it, not the (often private) top-level group.
    const team = [
      repo("~/c/mfe", "git@gl.acme.vn:ocb/credit/bpa/mfe.git", "ocb/credit/bpa/mfe"),
      repo("~/c/design", "git@gl.acme.vn:ocb/credit/bpa/design.git", "ocb/credit/bpa/design"),
      repo("~/c/api", "git@gl.acme.vn:ocb/credit/bpa/be/api.git", "ocb/credit/bpa/be/api"),
    ];
    expect(suggestGitlab(team).groups).toEqual(["ocb/credit/bpa"]);
  });

  it("ticks repos on the main host, or the known ones when there are any", () => {
    expect([...defaultPicks(found)]).toEqual(["~/c/pay", "~/c/inv", "~/c/web"]);
    expect([...defaultPicks([...found, repo("~/c/k", "git@gl.acme.vn:bb/k.git", "bb/k", true)])]).toEqual(["~/c/k"]);
  });

  it("adds a second scan to the first without duplicates", () => {
    expect(mergeFound([found[0]], [found[0], found[1]]).map((x) => x.path)).toEqual(["~/c/pay", "~/c/inv"]);
    expect(uniqueProjects(["bb/a", "BB/A", "", "bb/b"])).toEqual(["bb/a", "bb/b"]);
  });
});

describe("deploy components from repos", () => {
  const existing = [{ name: "pay", project: "bb/pay-service", tagPrefix: "pay-v", icon: null, color: null }];

  it("uses the detected prefix, otherwise an empty one", () => {
    const rows = componentRows(["bb/pay-service", "bb/inventory", "bb/pay-api", "bb/worker"], existing, [
      { project: "bb/inventory", prefix: "", latest: "2.0.0", prefixes: [{ prefix: "", latest: "2.0.0", count: 4 }] },
      { project: "bb/pay-api", prefix: "api-v", latest: "api-v1.0.0", prefixes: [{ prefix: "api-v", latest: "api-v1.0.0", count: 2 }] },
      { project: "bb/worker", prefixes: [] },
    ]);
    expect(rows.map((r) => [r.component.name, r.component.tagPrefix, r.existing])).toEqual([
      ["pay", "pay-v", true],
      ["inventory", "", false],
      ["pay-api", "api-v", false], // "pay" is taken
      ["worker", "", false],
    ]);
    expect([...defaultComponentPicks(rows)]).toEqual(["bb/inventory\n", "bb/pay-api\napi-v"]);
  });

  it("labels an empty prefix", () => {
    expect(prefixLabel("")).toBe("1.2.3 (no prefix)");
    expect(prefixLabel("pay-v")).toBe("pay-v1.2.3");
  });
});

describe("several components in one repo", () => {
  const comp = (name: string, project: string, tagPrefix: string) => ({ name, project, tagPrefix, icon: null, color: "#1f6bff" });
  const mfe = "ocb/bpa/mfe";
  const others = [comp("host", mfe, "host-v"), comp("editor", mfe, "editor-v"), comp("design", "ocb/bpa/design", "v")];

  it("follows the <name>-v pattern of the repo's other components", () => {
    expect(sharedPrefix(mfe, "report", others)).toBe("report-v");
  });

  it("guesses nothing for a new repo, a mixed one or an empty name", () => {
    expect(sharedPrefix("ocb/bpa/new", "report", others)).toBeNull();
    expect(sharedPrefix("ocb/bpa/design", "report", others)).toBeNull();
    expect(sharedPrefix(mfe, "", others)).toBeNull();
  });
});

describe("one repo, several tag prefixes", () => {
  const mfe = "ocb/bpa/mfe";
  const comp = (name: string, tagPrefix: string) => ({ name, project: mfe, tagPrefix, icon: null, color: null });
  const f = (prefix: string, latest: string, count: number) => ({ prefix, latest, count });

  it("names a component after its prefix", () => {
    expect(["host-v", "release-", "v", "", "app2-"].map(nameFromPrefix)).toEqual(["host", "release", "", "", "app2"]);
  });

  it("gives one row per prefix, keeps existing ones and ticks only the new ones", () => {
    const guess = { project: mfe, prefix: "host-v", latest: "host-v1.2.1", prefixes: [f("host-v", "host-v1.2.1", 9), f("editor-v", "editor-v0.5.3", 4), f("report-v", "report-v0.1.0", 1)] };
    const rows = componentRows([mfe], [comp("host", "host-v")], [guess]);
    expect(rows.map((r) => [r.component.name, r.component.tagPrefix, r.existing, r.found?.latest])).toEqual([
      ["host", "host-v", true, "host-v1.2.1"],
      ["editor", "editor-v", false, "editor-v0.5.3"],
      ["report", "report-v", false, "report-v0.1.0"],
    ]);
    expect([...defaultComponentPicks(rows)]).toEqual([`${mfe}\neditor-v`, `${mfe}\nreport-v`]);
  });

  it("names a prefix that is already a component name after the repo too", () => {
    const other = { name: "editor", project: "ocb/other", tagPrefix: "v", icon: null, color: null };
    const guess = { project: mfe, prefixes: [f("host-v", "host-v1.0.0", 2), f("editor-v", "editor-v1.0.0", 1)] };
    const rows = componentRows([mfe], [other], [guess]);
    expect(rows.map((r) => r.component.name)).toEqual(["host", "mfe-editor"]);
  });

  it("uses the repo's own name when the prefix names a taken component after the repo", () => {
    const other = { name: "payment", project: "bb/payment/payment-service", tagPrefix: "payment-v", icon: null, color: null };
    const guess = { project: "bb/payment-service", prefixes: [f("payment-v", "payment-v0.2.0", 3), f("refund-v", "refund-v1.0.0", 1)] };
    const rows = componentRows(["bb/payment-service"], [other], [guess]);
    expect(rows.map((r) => r.component.name)).toEqual(["payment-service", "refund"]);
  });
});

describe("first-run flow by the tools you use", () => {
  it("walks only the steps of the chosen tools", () => {
    expect(flowFor("both")).toEqual(["uses", "repos", "gitlab", "jira", "deploy", "agent", "ready"]);
    expect(flowFor("jira")).toEqual(["uses", "jira", "ready"]);
    expect(flowFor("gitlab")).toEqual(["uses", "repos", "gitlab", "deploy", "agent", "ready"]);
  });
  it("after importing a team config, goes to the first token still missing", () => {
    expect(afterImport("both", { jira: false, gitlab: false })).toBe("gitlab");
    expect(afterImport("jira", { jira: false, gitlab: false })).toBe("jira");
    expect(afterImport("both", { jira: false, gitlab: true })).toBe("jira");
    expect(afterImport("gitlab", { jira: false, gitlab: true })).toBe("deploy");
    expect(afterImport("jira", { jira: true, gitlab: false })).toBe("ready");
  });
  it("importing on the 'which tools' step stays there: the tools are not chosen yet", () => {
    const none = { jira: false, gitlab: false };
    expect(importLanding("uses", "both", none)).toBe("uses");
    expect(importLanding("repos", "both", none)).toBe("gitlab");
    expect(importLanding("jira", "jira", { jira: true, gitlab: false })).toBe("ready");
  });
});

describe("GitHub as the git host", () => {
  it("skips deploy and the LinearB agent, which still need GitLab", () => {
    expect(flowFor("both", "github")).toEqual(["uses", "repos", "gitlab", "jira", "ready"]);
    expect(flowFor("gitlab", "github")).toEqual(["uses", "repos", "gitlab", "ready"]);
    expect(flowFor("jira", "github")).toEqual(["uses", "jira", "ready"]);
  });
  it("the git host step needs the GitHub token", () => {
    expect(afterImport("gitlab", { jira: false, gitlab: true, github: false }, "github")).toBe("gitlab");
    expect(afterImport("both", { jira: false, gitlab: false, github: true }, "github")).toBe("jira");
    expect(afterImport("gitlab", { jira: false, gitlab: false, github: true }, "github")).toBe("ready");
  });
  it("guesses the host and the repos from the picked repos' origins", () => {
    const gh = [repo("/c/a", "git@github.com:acme/api.git", "acme/api"), repo("/c/b", "https://github.com/acme/web", "acme/web"), repo("/c/c", "git@gl.acme.vn:bb/x.git", "bb/x")];
    expect(guessHost(gh)).toBe("github");
    expect(suggestGithub(gh)).toEqual({ baseUrl: "https://github.com", repos: ["acme/api", "acme/web"] });
    expect(guessHost([repo("/c/c", "git@gl.acme.vn:bb/x.git", "bb/x")])).toBe("gitlab");
    expect(guessHost([])).toBe(null);
  });
});
