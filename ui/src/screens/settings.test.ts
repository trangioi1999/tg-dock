import { describe, expect, it } from "vitest";
import { componentFor } from "./Settings";

describe("adding several projects", () => {
  it("names a component after its project and fills the tag prefix", () => {
    expect(componentFor("bb/payment/payment-service", 0)).toMatchObject({ name: "payment", project: "bb/payment/payment-service", tagPrefix: "payment-v" });
    expect(componentFor("bb/payment/refund-worker", 1)).toMatchObject({ name: "refund-worker", tagPrefix: "refund-worker-v" });
    expect(componentFor("api", 2).name).toBe("api");
  });
  it("uses the full project name when the short one is taken", () => {
    expect(componentFor("bb/payment-service", 0, ["payment"]).name).toBe("payment-service");
  });
  it("gives each picked project its own colour", () => {
    expect(componentFor("a/x", 0).color).not.toBe(componentFor("a/y", 1).color);
  });
});
