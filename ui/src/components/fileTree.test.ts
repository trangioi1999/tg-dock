import { describe, expect, it } from "vitest";
import { buildTree } from "./FileTree";

const f = (path: string, additions = 1, deletions = 1) => ({ path, additions, deletions });

describe("buildTree", () => {
  it("nests folders and merges single-folder chains", () => {
    const t = buildTree([
      f("libs/editor/journeys/manager/internal/data-access/src/lib/services/banner.ts"),
      f("libs/editor/journeys/manager/internal/feat-editor/src/lib/editor.ts", 3, 3),
      f("libs/editor/journeys/manager/internal/feat-editor/src/lib/menu-bar/menu.html"),
      f("apps/host-e2e/src/theme/a.spec.ts"),
      f("README.md"),
    ]);
    expect(t.dirs.map((d) => d.name)).toEqual(["apps/host-e2e/src/theme", "libs/editor/journeys/manager/internal"]);
    expect(t.files.map((x) => x.path)).toEqual(["README.md"]);
    const internal = t.dirs[1];
    expect(internal.count).toBe(3);
    expect(internal.additions).toBe(5);
    expect(internal.dirs.map((d) => d.name)).toEqual(["data-access/src/lib/services", "feat-editor/src/lib"]);
    const lib = internal.dirs[1];
    expect(lib.path).toBe("libs/editor/journeys/manager/internal/feat-editor/src/lib");
    expect(lib.files.map((x) => x.path.split("/").pop())).toEqual(["editor.ts"]);
    expect(lib.dirs.map((d) => d.name)).toEqual(["menu-bar"]);
  });
});
