import { describe, expect, it } from "vitest";
import { diffPath, parseUnifiedDiff } from "./diff";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,4 +10,5 @@ export function pay(order: Order) {
   const total = order.total;
-  if (total) {
+  if (total == null) return;
+  if (total > 0) {
     charge(total);
\\ No newline at end of file
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const x = 1;
+export const y = 2;
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
diff --git a/x/before.ts b/x/after.ts
similarity index 90%
rename from x/before.ts
rename to x/after.ts
`;

describe("parseUnifiedDiff", () => {
  const files = parseUnifiedDiff(DIFF);

  it("splits files and detects their status", () => {
    expect(files.map((f) => [diffPath(f), f.status, f.binary])).toEqual([
      ["src/a.ts", "modified", false],
      ["src/new.ts", "added", false],
      ["old.txt", "deleted", false],
      ["img.png", "modified", true],
      ["x/after.ts", "renamed", false],
    ]);
    expect(files[4].oldPath).toBe("x/before.ts");
  });

  it("numbers lines on both sides and counts changes", () => {
    const [a] = files;
    expect(a.additions).toBe(2);
    expect(a.deletions).toBe(1);
    expect(a.hunks).toHaveLength(1);
    expect(a.hunks[0].context).toBe("export function pay(order: Order) {");
    expect(a.hunks[0].lines).toEqual([
      { kind: "ctx", text: "  const total = order.total;", oldNo: 10, newNo: 10 },
      { kind: "del", text: "  if (total) {", oldNo: 11 },
      { kind: "add", text: "  if (total == null) return;", newNo: 11 },
      { kind: "add", text: "  if (total > 0) {", newNo: 12 },
      { kind: "ctx", text: "    charge(total);", oldNo: 12, newNo: 13 },
      { kind: "note", text: "No newline at end of file" },
    ]);
    expect(files[1].hunks[0].lines.map((l) => l.newNo)).toEqual([1, 2]);
    expect(files[2].hunks[0].lines).toEqual([{ kind: "del", text: "bye", oldNo: 1 }]);
  });

  it("keeps the cut marker and ignores text before the first file", () => {
    const cut = parseUnifiedDiff(`junk\ndiff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b\n… (diff bị cắt bớt)`);
    expect(cut).toHaveLength(1);
    expect(cut[0].hunks[0].lines.at(-1)).toEqual({ kind: "note", text: "… (diff bị cắt bớt)" });
    expect(parseUnifiedDiff("")).toEqual([]);
  });
});
