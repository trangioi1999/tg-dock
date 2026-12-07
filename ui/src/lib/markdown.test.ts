import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("reads a review-bot comment: bold, code, a suggestion, and drops the hidden marker", () => {
    const blocks = parseMarkdown(
      [
        '🔴 Bug - **"View-only users lose export access"**: Keep `canExportReport` on `entitlements.Reports.view`.',
        "```suggestion",
        "    public readonly canExportReport = toSignal(",
        "      this.service.resolve(entitlements.Reports.view),",
        "    );",
        "```",
        "<!-- GS:ReviewPR-a414389e: issue_1 -->",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.t)).toEqual(["p", "code"]);
    expect(blocks[0]).toEqual({
      t: "p",
      children: [
        { t: "text", text: "🔴 Bug - " },
        { t: "strong", children: [{ t: "text", text: '"View-only users lose export access"' }] },
        { t: "text", text: ": Keep " },
        { t: "code", text: "canExportReport" },
        { t: "text", text: " on " },
        { t: "code", text: "entitlements.Reports.view" },
        { t: "text", text: "." },
      ],
    });
    // The common indentation is removed.
    expect(blocks[1]).toEqual({ t: "code", lang: "suggestion", text: "public readonly canExportReport = toSignal(\n  this.service.resolve(entitlements.Reports.view),\n);" });
  });

  it("reads headings, lists, quotes and rules", () => {
    expect(parseMarkdown("## Plan\n1. Edit a.ts\n2. Add test\n   for zero\n\n- x\n> note\n---").map((b) => b.t)).toEqual(["heading", "list", "list", "quote", "rule"]);
    const [, list] = parseMarkdown("## Plan\n1. Edit a.ts\n2. Add test\n   for zero");
    expect(list).toMatchObject({ t: "list", ordered: true, items: [[{ text: "Edit a.ts" }], [{ text: "Add test\nfor zero" }]] });
  });

  it("only links to http(s) and keeps other text as text", () => {
    expect(parseInline("[ok](https://gitlab.test/a) [bad](javascript:alert(1))")).toEqual([
      { t: "link", text: "ok", href: "https://gitlab.test/a" },
      { t: "text", text: " [bad](javascript:alert(1))" },
    ]);
    expect(parseInline("a * b * c")).toEqual([{ t: "text", text: "a * b * c" }]);
  });
});
