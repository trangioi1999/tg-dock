import { describe, expect, it } from "vitest";
import { deployComponents } from "../mock/fixtures";
import { actionLabel, applyFilter, canTag, hasNew, filterCounts, groupsOf, keepSelectable, nextAction, nextTag, pipelineLine, pipelineTone, quickPicks, tagLabel, stageLabel, flowStages } from "./deploy";

describe("deploy helpers", () => {
  const list = deployComponents();
  const payment = list.find((c) => c.name === "payment")!;

  it("computes the next tag like the core", () => {
    expect(nextTag(payment, "patch")).toBe("payment-v0.2.11");
    expect(nextTag(payment, "minor")).toBe("payment-v0.3.0");
    expect(nextTag(payment, "major")).toBe("payment-v1.0.0");
    expect(nextTag({ tagPrefix: "x-v", latestVersion: undefined }, "patch")).toBe("x-v0.0.1");
    // No prefix configured: bare version tags stay bare.
    expect(nextTag({ tagPrefix: "", latestVersion: [3, 6, 9] }, "patch")).toBe("3.6.10");
  });

  it("allows a tag on any existing branch, new commits or not (a redeploy for dependencies)", () => {
    const worker = list.find((c) => c.name === "refund-worker")!;
    expect(canTag(payment, "develop")).toBe(true);
    expect(canTag(worker, "develop")).toBe(true);
    expect(hasNew(payment, "develop")).toBe(true);
    expect(hasNew(worker, "develop")).toBe(false);
    expect(canTag({ ...payment, branches: [{ name: "develop", missing: true }] } as typeof payment, "develop")).toBe(false);
    expect(keepSelectable(list, ["payment", "refund-worker"], "develop")).toEqual(["payment", "refund-worker"]);
  });

  it("filters, counts and groups", () => {
    const counts = filterCounts(list, ["payment"], "develop");
    expect(counts.all).toBe(list.length);
    expect(counts.failed).toBe(1);
    expect(applyFilter(list, "failed", [], "develop", "").map((c) => c.name)).toEqual(["gateway"]);
    expect(applyFilter(list, "all", [], "develop", "gate").map((c) => c.name)).toEqual(["gateway"]);
    expect(groupsOf(list).map((g) => g.label)).toEqual(["Payment", "Core", "Web", "Ops"]);
  });

  it("offers quick picks with known component names", () => {
    const picks = quickPicks(list, [{ name: "Thanh toán", components: ["payment", "refund-worker", "gone"] }], "develop");
    expect(picks[0]).toMatchObject({ label: "Thanh toán", names: ["payment", "refund-worker"] });
    expect(picks.at(-1)?.label).toBe("Everything with new commits");
  });

  it("finds the next pipeline action", () => {
    expect(nextAction(payment.stages)).toBeUndefined();
    const host = list.find((c) => c.name === "host")!;
    expect(pipelineLine(host)).toBe("Waiting for you to run uat");
    expect(actionLabel(nextAction(host.stages)!)).toBe("Run uat");
    const gw = list.find((c) => c.name === "gateway")!;
    expect(actionLabel(nextAction(gw.stages)!)).toBe("Retry dev");
  });

  it("colours the status line by what the pipeline is doing", () => {
    const host = list.find((c) => c.name === "host")!;
    expect(pipelineTone(host)).toBe("manual");
    expect(pipelineTone(list.find((c) => c.name === "gateway")!)).toBe("fail");
    const stage = (status: "success" | "running" | "pending") => ({ ...host.stages![0], status });
    expect(pipelineTone({ ...host, stages: [stage("success"), stage("running")] })).toBe("run");
    expect(pipelineTone({ ...host, stages: [stage("pending"), stage("pending")] })).toBe("queue");
    expect(pipelineTone({ ...host, stages: [stage("success")] })).toBe("ok");
    expect(pipelineTone({ ...host, pipeline: undefined, stages: undefined })).toBe("muted");
  });

  it("says a tag TG Dock just created is waiting for its pipeline, not that it has none", () => {
    const fresh = { ...payment, pipeline: undefined, stages: undefined };
    const watch = { component: "payment", project: payment.project, tag: payment.latestTag!, pipeline: undefined, done: false, timedOut: false };
    expect(pipelineLine(fresh)).toBe("No pipeline for this tag");
    expect(pipelineLine(fresh, watch)).toBe("Waiting for GitLab to start the pipeline…");
    expect(pipelineLine(fresh, { ...watch, pipeline: { status: "pending", rawStatus: "pending" } })).toBe("Pipeline pending…");
    expect(pipelineLine(fresh, { ...watch, timedOut: true })).toBe("GitLab didn't start a pipeline for this tag");
    expect(pipelineLine(fresh, { ...watch, tag: "payment-v0.0.1" })).toBe("No pipeline for this tag");
  });
});

describe("tagLabel", () => {
  it("shows the real tag, adding the component only when the tag does not name it", () => {
    expect(tagLabel("host", "host-v1.0.13")).toBe("host-v1.0.13");
    expect(tagLabel("loan-approval", "3.6.10")).toBe("loan-approval 3.6.10");
    expect(tagLabel("operation", "v0.0.5")).toBe("operation v0.0.5");
  });
});

describe("stage chips", () => {
  const s = (name: string, status: string) => ({ name, status, jobs: [] }) as unknown as import("../bindings/DeployStage").DeployStage;
  it("names stages by environment", () => {
    expect(stageLabel("deploy dev")).toBe("dev");
    expect(stageLabel("deploy-UAT")).toBe("uat");
    expect(stageLabel("production")).toBe("prod");
    expect(stageLabel("smoke test")).toBe("smoke test");
    expect(stageLabel("devtools")).toBe("devtools");
  });
  it("keeps build and one chip per environment, with the worse status; gates after a failure are plain", () => {
    expect(flowStages([s("build", "success"), s("deploy dev", "success"), s("smoke dev", "failed"), s("smoke test", "skipped"), s("deploy uat", "pending"), s("deploy prod", "manual")])).toEqual([
      { label: "build", status: "success" },
      { label: "dev", status: "failed" },
      { label: "uat", status: "pending" },
      { label: "prod", status: "unknown" },
    ]);
  });
  it("keeps a manual gate runnable when nothing before it failed", () => {
    expect(flowStages([s("build", "success"), s("deploy uat", "success"), s("deploy prod", "manual")]).pop()?.status).toBe("manual");
  });
  it("shows every stage when none is an environment", () => {
    expect(flowStages([s("build", "success"), s("test", "running")]).map((x) => x.label)).toEqual(["build", "test"]);
  });
});
