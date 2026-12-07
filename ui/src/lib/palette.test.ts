import { describe, expect, it } from "vitest";
import { filterPalette, fold, type PaletteItem } from "./palette";

const items: PaletteItem[] = [
  { id: "s:tasks", group: "Screens", title: "Công việc" },
  { id: "s:mr", group: "Screens", title: "Merge Request" },
  { id: "c:refresh", group: "Commands", title: "Làm mới", keywords: "refresh reload" },
  { id: "t:415", group: "Tasks", code: "PAY-415", title: "API hoàn tiền một phần" },
  { id: "t:4150", group: "Tasks", code: "PAY-4150", title: "Ghi log" },
  { id: "t:416", group: "Tasks", code: "PAY-416", title: "Ghi log giao dịch hoàn tiền" },
  { id: "m:482", group: "Merge requests", code: "!482", title: "PAY-415 API hoàn tiền" },
  { id: "d:host", group: "Deploy", title: "host", hint: "bb/host" },
];

const ids = (q: string, limit?: number) => filterPalette(items, q, limit).map((i) => i.id);

describe("palette filter", () => {
  it("lists screens and commands for an empty query", () => {
    expect(ids("")).toEqual(["c:refresh", "s:tasks", "s:mr"]);
  });

  it("ignores accents and case", () => {
    expect(fold("Công Việc Đã")).toBe("cong viec da");
    expect(ids("cong viec")).toEqual(["s:tasks"]);
    expect(ids("HOAN TIEN")).toEqual(["t:415", "t:416", "m:482"]);
  });

  it("needs every word and puts exact codes first", () => {
    expect(ids("pay-415")).toEqual(["t:415", "t:4150", "m:482"]);
    expect(ids("482")).toEqual(["m:482"]);
    expect(ids("ghi hoan")).toEqual(["t:416"]);
  });

  it("matches keywords and hints, and caps each group", () => {
    expect(ids("reload")).toEqual(["c:refresh"]);
    expect(ids("bb/host")).toEqual(["d:host"]);
    expect(ids("pay", 1)).toEqual(["t:415", "m:482"]);
  });
});
