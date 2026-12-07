import { beforeEach, describe, expect, it } from "vitest";
import type { BoardState } from "../bindings/BoardState";
import type { ReviewRun } from "../bindings/ReviewRun";
import { attentionItems, loadSeen, saveSeen } from "./attention";

const mr = (iid: number, updatedAt: string, approvedByMe = false) => ({ projectId: 1, iid, title: `MR ${iid}`, updatedAt, approvedByMe, author: { username: "lan", name: "Phạm Lan" }, reviewers: [] });

const board = {
  mr: { data: { me: "me", review: [mr(1, "2026-12-07T10:00:00Z"), mr(2, "2026-12-07T12:00:00Z", true)], assigned: [], created: [] } },
  deploy: {
    data: {
      components: [
        { name: "gateway", latestTag: "gateway-v1.4.2", latestAt: "2026-12-07T11:00:00Z", stages: [{ name: "dev", status: "failed", jobs: [{ name: "deploy-dev", status: "failed", action: "retry" }] }] },
        { name: "worker", latestTag: "worker-v0.1.29", stages: [{ name: "dev", status: "success", jobs: [] }] },
      ],
    },
  },
  linearb: { data: { bot: "linearb", items: [{ mr: mr(3, "2026-12-06T00:00:00Z"), threads: [{ createdAt: "2026-12-07T09:00:00Z" }, { createdAt: "2026-12-07T09:30:00Z" }] }] } },
} as unknown as BoardState;

describe("attention", () => {
  beforeEach(() => localStorage.clear());

  it("lists what waits on me, newest first, skipping MRs I approved and deploys with nothing to do", () => {
    const items = attentionItems(board, []);
    expect(items.map((x) => x.kind)).toEqual(["deployFailed", "mr", "linearb"]);
    expect(items[0].title).toBe("Dev pipeline failed");
    expect(items[1].title).toBe("Phạm Lan asked you to review !1");
    expect(items[2].title).toBe("2 LinearB comments on !3");
    expect(items[2].at).toBe("2026-12-07T09:30:00Z");
  });

  it("adds agent runs that wait for my approval", () => {
    const run = { id: "r1", status: "awaiting_approval", agent: "claude", projectId: 1, mrIid: 479, discussionIds: ["a"], resolvedIds: [], log: [], createdAt: "2026-12-07T13:00:00Z" } as unknown as ReviewRun;
    const items = attentionItems(null, [run, { ...run, id: "r2", status: "coding" }]);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Claude Code fixed 1 comment on !479");
  });

  it("remembers seen ids only while they are still listed", () => {
    const items = attentionItems(board, []);
    saveSeen(new Set([items[0].id, "gone"]), items);
    expect([...loadSeen()]).toEqual([items[0].id]);
  });
});
