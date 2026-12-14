import { describe, expect, it } from "vitest";
import type { DeployStage } from "../bindings/DeployStage";
import type { EnvDeploy } from "../bindings/EnvDeploy";
import type { VersionTag } from "../bindings/VersionTag";
import { branchTone, deployingEnvs, direction, envName, envSlots, liveEnvs, shortTag } from "./redeploy";

const stage = (name: string, ...jobs: string[]): DeployStage => ({
  name,
  status: "success",
  jobs: jobs.map((n, i) => ({ id: i, name: n, status: "success", rawStatus: "success", allowFailure: false })),
});

describe("redeploy", () => {
  it("names environments after their deploy job", () => {
    expect(envName("deploy-dev")).toBe("dev");
    expect(envName("deploy_uat")).toBe("uat");
    expect(envName("deploy:prod")).toBe("prod");
    expect(envName("dev-deploy")).toBe("dev");
    expect(envName("deploy")).toBe("deploy");
  });

  it("colors branches by kind", () => {
    expect(branchTone("develop")).toBe("violet");
    expect(branchTone("master")).toBe("green");
    expect(branchTone("release/1.4")).toBe("orange");
    expect(branchTone("hotfix/login")).toBe("red");
    expect(branchTone("feature/x")).toBe("blue");
  });

  it("lists deploy jobs after the build stage, with what they run", () => {
    const stages = [stage("build", "compile", "deploy-image"), stage("deploy dev", "deploy-dev"), stage("smoke test", "smoke-dev"), stage("deploy UAT", "deploy-uat")];
    const envs: EnvDeploy[] = [
      { job: "deploy-uat", stage: "deploy UAT", tag: "host-v1.0.20" },
      { job: "deploy-dev", stage: "deploy dev", tag: "host-v1.0.22", deploying: "host-v1.0.24" },
      { job: "deploy-sandbox", stage: "deploy", tag: "host-v1.0.19" },
      { job: "compile", stage: "build", tag: "host-v1.0.24" },
    ];
    const slots = envSlots(envs, stages);
    expect(slots.map((s) => [s.env, s.live?.tag])).toEqual([
      ["dev", "host-v1.0.22"],
      ["uat", "host-v1.0.20"],
      ["sandbox", "host-v1.0.19"],
    ]);
    expect(liveEnvs(slots, "host-v1.0.20").map((s) => s.env)).toEqual(["uat"]);
    expect(deployingEnvs(slots, "host-v1.0.24").map((s) => s.env)).toEqual(["dev"]);
    // No deploy-looking job: every later job counts.
    expect(envSlots([], [stage("build", "a"), stage("dev", "ship-dev")]).map((s) => s.env)).toEqual(["ship-dev"]);
    expect(envSlots(envs, null).map((s) => s.env)).toEqual(["uat", "dev", "sandbox"]);
  });

  it("tells an upgrade from a rollback", () => {
    const tags = ["host-v1.0.24", "host-v1.0.23", "host-v1.0.22"].map((tag) => ({ tag, sha: "" }) as VersionTag);
    expect(direction(tags, "host-v1.0.22", "host-v1.0.24")).toBe("newer");
    expect(direction(tags, "host-v1.0.24", "host-v1.0.23")).toBe("older");
    expect(direction(tags, "host-v1.0.23", "host-v1.0.23")).toBe("same");
    expect(direction(tags, undefined, "host-v1.0.23")).toBeUndefined();
    expect(direction(tags, "host-v0.9.0", "host-v1.0.23")).toBeUndefined();
  });

  it("shortens tags", () => {
    expect(shortTag("host-v1.0.23", "host-v")).toBe("v1.0.23");
    expect(shortTag("3.6.10", "")).toBe("3.6.10");
  });
});
