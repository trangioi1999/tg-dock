// Parse a unified git diff (`git diff --staged`) into files, hunks and numbered lines for the diff viewer.

export type DiffLineKind = "add" | "del" | "ctx" | "note";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Line number in the old file (del, ctx). */
  oldNo?: number;
  /** Line number in the new file (add, ctx). */
  newNo?: number;
}

export interface DiffHunk {
  header: string;
  /** Text after the second "@@", usually the enclosing function. */
  context: string;
  lines: DiffLine[];
}

export interface DiffFile {
  oldPath: string;
  newPath: string;
  status: "modified" | "added" | "deleted" | "renamed";
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

/** Path shown for a file: the new path, or the old one for a deleted file. */
export const diffPath = (file: DiffFile) => (file.status === "deleted" ? file.oldPath : file.newPath);

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

const stripPrefix = (path: string) => path.replace(/^"?[ab]\//, "").replace(/"$/, "");

export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldNo = 0;
  let newNo = 0;

  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git (\S+) (\S+)$/);
      file = {
        oldPath: m ? stripPrefix(m[1]) : "",
        newPath: m ? stripPrefix(m[2]) : "",
        status: "modified",
        binary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      files.push(file);
      hunk = undefined;
      continue;
    }
    if (!file) continue;

    if (!hunk) {
      // File header lines, before the first hunk.
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      else if (line.startsWith("rename from ")) {
        file.status = "renamed";
        file.oldPath = line.slice("rename from ".length);
      } else if (line.startsWith("rename to ")) file.newPath = line.slice("rename to ".length);
      else if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) file.binary = true;
      else if (line.startsWith("--- ") && line !== "--- /dev/null") file.oldPath = stripPrefix(line.slice(4));
      else if (line.startsWith("+++ ") && line !== "+++ /dev/null") file.newPath = stripPrefix(line.slice(4));
    }

    const h = line.match(HUNK);
    if (h) {
      hunk = { header: line, context: h[3].trim(), lines: [] };
      file.hunks.push(hunk);
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      continue;
    }
    if (!hunk) continue;

    if (line.startsWith("+")) {
      hunk.lines.push({ kind: "add", text: line.slice(1), newNo: newNo++ });
      file.additions++;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "del", text: line.slice(1), oldNo: oldNo++ });
      file.deletions++;
    } else if (line.startsWith("\\")) {
      hunk.lines.push({ kind: "note", text: line.slice(1).trim() });
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ kind: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    } else if (line.startsWith("… ")) {
      // The runner's own marker when the diff was cut.
      hunk.lines.push({ kind: "note", text: line });
    }
    // An empty line is the end of the diff (git prefixes empty context lines with a space).
  }
  return files;
}
