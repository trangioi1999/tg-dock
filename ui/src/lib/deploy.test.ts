import { describe, expect, it } from "vitest";
import { deployComponents } from "../mock/fixtures";
import { actionLabel, applyFilter, canTag, filterCounts, groupsOf, keepSelectable, nextAction, nextTag, pipelineLine, quickPicks } from "./deploy";

describe("deploy helpers", () => {
  const list = deployComponents();
  const payment = list.find((c) => c.name === "payment")!;

  it("computes the next tag like the core", () => {
    expect(nextTag(payment, "patch")).toBe("payment-v0.2.11");
    expect(nextTag(payment, "minor")).toBe("payment-v0.3.0");
    expect(nextTag(payment, "major")).toBe("payment-v1.0.0");
    expect(nextTag({ tagPrefix: "x-v", latestVersion: undefined }, "patch")).toBe("x-v0.0.1");
  });

  it("allows tags only where the branch has new commits", () => {
    expect(canTag(payment, "develop")).toBe(true);
    expect(canTag(payment, "master")).toBe(false);
    expect(canTag(list.find((c) => c.name === "refund-worker")!, "develop")).toBe(false);
    expect(keepSelectable(list, ["payment", "refund-worker"], "develop")).toEqual(["payment"]);
  });

  it("filters, counts and groups", () => {
    const counts = filterCounts(list, ["payment"], "develop");
    expect(counts.all).toBe(list.length);
    expect(counts.failed).toBe(1);
    expect(applyFilter(list, "failed", [], "develop", "").map((c) => c.name)).toEqual(["gateway"]);
    expect(applyFilter(list, "all", [], "develop", "gate").map((c) => c.name)).toEqual(["gateway"]);
    expect(groupsOf(list).map((g) => g.label)).toEqual(["Payment", "Core", "Web", "Ops"]);
  });

  it("offers quick picks with taggable names only", () => {
    const picks = quickPicks(list, [{ name: "Thanh toán", components: ["payment", "refund-worker"] }], "develop");
    expect(picks[0]).toMatchObject({ label: "Thanh toán", names: ["payment"] });
    expect(picks.at(-1)?.label).toBe("Mọi thứ có commit mới");
  });

  it("finds the next pipeline action", () => {
    expect(nextAction(payment.stages)).toBeUndefined();
    const host = list.find((c) => c.name === "host")!;
    expect(pipelineLine(host)).toBe("Chờ bạn chạy tay uat");
    expect(actionLabel(nextAction(host.stages)!)).toBe("Chạy uat");
    const gw = list.find((c) => c.name === "gateway")!;
    expect(actionLabel(nextAction(gw.stages)!)).toBe("Chạy lại dev");
  });
});
