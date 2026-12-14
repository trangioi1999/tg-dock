import { describe, expect, it } from "vitest";
import type { DesktopNotice } from "../bindings/DesktopNotice";
import { addCards, ageLabel, look, MAX_CARDS, SHOW_MS, shownCards, tick } from "./desktopNotices";

const n = (id: number): DesktopNotice => ({ id, kind: "review", source: "Merge requests", title: `t${id}`, body: "b", meta: null, action: "Review", web: null, at: "2026-12-14T10:00:00Z" });

describe("desktop notices", () => {
  it("puts new cards on top, newest first, without repeats", () => {
    const cards = addCards(addCards([], [n(1)]), [n(2), n(3), n(1)]);
    expect(cards.map((c) => c.notice.id)).toEqual([3, 2, 1]);
  });
  it("shows three and folds the rest", () => {
    const { shown, more } = shownCards(addCards([], [n(1), n(2), n(3), n(4), n(5)]));
    expect(shown.length).toBe(MAX_CARDS);
    expect(more).toBe(2);
  });
  it("counts down only the shown cards; folded ones move up when room frees", () => {
    let cards = addCards([], [n(1), n(2), n(3), n(4)]);
    cards = tick(cards, SHOW_MS - 1);
    expect(cards.length).toBe(4);
    cards = tick(cards, 1);
    expect(cards.map((c) => c.notice.id)).toEqual([1]);
    expect(cards[0].left).toBe(SHOW_MS);
  });
  it("colours by kind", () => {
    expect(look("pipeline-failed")).toEqual({ icon: "alert", tone: "red" });
    expect(look("pipeline-manual").tone).toBe("amber");
    expect(look("review").icon).toBe("lab");
  });
  it("says the age in Vietnamese", () => {
    const at = "2026-12-14T10:00:00Z";
    const t = new Date(at).getTime();
    expect(ageLabel(at, t + 20_000)).toBe("vừa xong");
    expect(ageLabel(at, t + 5 * 60_000)).toBe("5 phút");
    expect(ageLabel(at, t + 125 * 60_000)).toBe("2 giờ");
  });
});
