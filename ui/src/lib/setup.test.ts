import { describe, expect, it } from "vitest";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import { componentRows, defaultComponentPicks, defaultPicks, mergeFound, prefixLabel, remoteHost, sharedPrefix, suggestGitlab, uniqueProjects } from "./setup";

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

  it("suggests the main host and its top-level groups, most used first", () => {
    expect(suggestGitlab(found)).toEqual({ baseUrl: "https://gl.acme.vn", groups: ["bb", "fe"] });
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
      { project: "bb/inventory", prefix: "", latest: "2.0.0" },
      { project: "bb/pay-api", prefix: "api-v", latest: "api-v1.0.0" },
      { project: "bb/worker" },
    ]);
    expect(rows.map((r) => [r.component.name, r.component.tagPrefix, r.existing])).toEqual([
      ["pay", "pay-v", true],
      ["inventory", "", false],
      ["pay-api", "api-v", false], // "pay" is taken
      ["worker", "", false],
    ]);
    expect([...defaultComponentPicks(rows)]).toEqual(["bb/inventory", "bb/pay-api"]);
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
