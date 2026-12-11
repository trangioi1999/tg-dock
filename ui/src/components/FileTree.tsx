// Changed files by folder (or as a list), each with a file-type icon, +/− counts and a bar; a click
// opens the diff inline. Review comments sit under the line they are on. "Viewed" marks are kept
// in localStorage and reset when the key (e.g. the head commit) changes.

import type { ComponentChildren } from "preact";
import { Fragment } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { DiffFile, DiffLine } from "../lib/diff";
import { scrollToElement } from "../lib/smoothScroll";
import { Markdown } from "./Markdown";

export interface TreeFile {
  path: string;
  additions: number;
  deletions: number;
  isNew?: boolean;
  deleted?: boolean;
  renamedFrom?: string;
  /** Parsed diff; undefined when too large or binary (`note` says why). */
  diff?: DiffFile;
  note?: string;
}

export interface InlineComment {
  id: string;
  path: string;
  line?: number;
  author: string;
  bot?: boolean;
  kind?: { label: string; tone: string };
  body: string;
  when?: string;
  actions?: ComponentChildren;
}

/** Badge colour and letters (or a glyph) by file type. */
export function fileIcon(path: string): { c: string; label?: string; glyph?: "test" | "db" | "cfg" | "img" } {
  const name = path.split("/").pop() ?? path;
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (/\.(test|spec)\.[jt]sx?$/.test(name) || /_test\.(go|py)$/.test(name)) return { c: "#12b76a", glyph: "test" };
  if (ext === "sql" || /migration/i.test(path)) return { c: "#e38c00", glyph: "db" };
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) return { c: "#ee46bc", glyph: "img" };
  if (["yml", "yaml", "toml", "ini", "env", "lock"].includes(ext) || name.startsWith(".") || name === "Dockerfile") return { c: "#667085", glyph: "cfg" };
  const map: Record<string, [string, string]> = {
    ts: ["TS", "#3178c6"],
    tsx: ["TSX", "#3178c6"],
    js: ["JS", "#d4a106"],
    jsx: ["JSX", "#d4a106"],
    mjs: ["JS", "#d4a106"],
    json: ["{}", "#cb8a00"],
    md: ["MD", "#475467"],
    css: ["CSS", "#7a5af8"],
    scss: ["SCSS", "#c6538c"],
    html: ["HTML", "#e34c26"],
    rs: ["RS", "#b7410e"],
    go: ["GO", "#00add8"],
    py: ["PY", "#3572a5"],
    java: ["JV", "#b07219"],
    kt: ["KT", "#a97bff"],
    cs: ["C#", "#178600"],
    php: ["PHP", "#4f5d95"],
    rb: ["RB", "#cc342d"],
    sh: ["SH", "#475467"],
    vue: ["VUE", "#41b883"],
    xml: ["XML", "#e38c00"],
  };
  const hit = map[ext];
  return hit ? { label: hit[0], c: hit[1] } : { label: (ext || name).slice(0, 3).toUpperCase(), c: "#667085" };
}

export function FileIcon({ path }: { path: string }) {
  const i = fileIcon(path);
  const s = { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "#fff", "stroke-width": 2.6, "stroke-linecap": "round" as const, "aria-hidden": true };
  return (
    <span class="fi" style={{ "--c": i.c }}>
      {i.glyph === "test" ? (
        <svg {...s}>
          <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />
        </svg>
      ) : i.glyph === "db" ? (
        <svg {...s}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
        </svg>
      ) : i.glyph === "img" ? (
        <svg {...s}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 16l5-5 5 5M14 14l2-2 5 5" />
        </svg>
      ) : i.glyph === "cfg" ? (
        <svg {...s}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
        </svg>
      ) : (
        i.label
      )}
    </span>
  );
}

const Folder = ({ test }: { test?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill={test ? "#a6e8c4" : "#8fb4ff"} aria-hidden="true">
    <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);
const Chev = ({ cls, size = 12 }: { cls: string; size?: number }) => (
  <svg class={cls} width={size} height={size} aria-hidden="true">
    <use href="#i-chev" />
  </svg>
);

function loadViewed(key: string | undefined): Record<string, boolean> {
  if (!key) return {};
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    return {};
  }
}

/** A folder of the "By folder" tree. Chains of folders holding a single folder and no files are
 * merged into one node ("libs/editor/src"), as in VS Code's compact folders. */
export interface DirNode {
  /** Shown name: one folder or a merged chain. */
  name: string;
  /** Full path of the (last) folder. */
  path: string;
  dirs: DirNode[];
  files: TreeFile[];
  /** Files in this folder and below. */
  count: number;
  additions: number;
  deletions: number;
}

/** Files as a folder tree; the root holds the top-level folders and the files without a folder. */
export function buildTree(files: TreeFile[]): DirNode {
  const root: DirNode = { name: "", path: "", dirs: [], files: [], count: 0, additions: 0, deletions: 0 };
  for (const f of files) {
    const parts = f.path.split("/");
    parts.pop();
    let node = root;
    const chain = [root];
    for (const part of parts) {
      const path = node.path ? `${node.path}/${part}` : part;
      let next = node.dirs.find((d) => d.path === path);
      if (!next) {
        next = { name: part, path, dirs: [], files: [], count: 0, additions: 0, deletions: 0 };
        node.dirs.push(next);
      }
      node = next;
      chain.push(node);
    }
    node.files.push(f);
    for (const n of chain) {
      n.count += 1;
      n.additions += f.additions;
      n.deletions += f.deletions;
    }
  }
  const compact = (n: DirNode): DirNode => {
    let cur = n;
    while (cur !== root && cur.files.length === 0 && cur.dirs.length === 1) {
      const only = cur.dirs[0];
      cur = { ...only, name: `${cur.name}/${only.name}` };
    }
    return {
      ...cur,
      dirs: cur.dirs.map(compact).sort((a, b) => a.name.localeCompare(b.name)),
      files: [...cur.files].sort((a, b) => a.path.localeCompare(b.path)),
    };
  };
  return compact(root);
}

function allDirs(n: DirNode): string[] {
  return n.dirs.flatMap((d) => [d.path, ...allDirs(d)]);
}

/** A request to open a file and scroll to one inline comment; `n` changes on every click. */
export interface Jump {
  path: string;
  id: string;
  n: number;
}

export function FileTree(props: {
  files: TreeFile[];
  total?: number;
  comments?: InlineComment[];
  viewedKey?: string;
  jump?: Jump;
  title?: string;
  fileActions?: (f: TreeFile) => ComponentChildren;
  footer?: ComponentChildren;
}) {
  const { files } = props;
  const [flat, setFlat] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [closedDirs, setClosedDirs] = useState<Record<string, boolean>>({});
  const [viewed, setViewed] = useState(() => loadViewed(props.viewedKey));
  useEffect(() => setViewed(loadViewed(props.viewedKey)), [props.viewedKey]);
  const byPath = useMemo(() => {
    const m = new Map<string, InlineComment[]>();
    for (const c of props.comments ?? []) if (c.path) m.set(c.path, [...(m.get(c.path) ?? []), c]);
    return m;
  }, [props.comments]);

  const tree = useMemo(() => buildTree(files), [files]);
  const sorted = useMemo(() => [...files].sort((a, b) => a.path.localeCompare(b.path)), [files]);

  useEffect(() => {
    const j = props.jump;
    if (!j) return;
    setOpen((o) => ({ ...o, [j.path]: true }));
    // Open every folder above the file.
    const parts = j.path.split("/").slice(0, -1);
    setClosedDirs((c) => ({ ...c, ...Object.fromEntries(parts.map((_, i) => [parts.slice(0, i + 1).join("/"), false])) }));
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-cid="${CSS.escape(j.id)}"]`) ?? document.querySelector<HTMLElement>(`[data-fpath="${CSS.escape(j.path)}"]`);
      if (!el) return;
      scrollToElement(el, { block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1400);
    }, 60);
  }, [props.jump?.n]);

  const setSeen = (path: string, v: boolean) => {
    const next = { ...viewed, [path]: v };
    setViewed(next);
    if (props.viewedKey)
      try {
        localStorage.setItem(props.viewedKey, JSON.stringify(next));
      } catch {
        /* ignore */
      }
  };
  const seen = files.filter((f) => viewed[f.path]).length;
  const setAll = (v: boolean) => {
    setClosedDirs(Object.fromEntries(allDirs(tree).map((d) => [d, !v])));
    if (!v) setOpen({});
  };

  const fileRow = (f: TreeFile, depth = 0) => {
    const name = f.path.split("/").pop();
    const dir = f.path.slice(0, f.path.length - (name?.length ?? 0));
    const sum = f.additions + f.deletions || 1;
    const isOpen = !!open[f.path];
    const n = byPath.get(f.path)?.length ?? 0;
    const toggle = () => setOpen({ ...open, [f.path]: !isOpen });
    return (
      <Fragment key={f.path}>
        <div
          class={`file ${isOpen ? "open" : ""} ${viewed[f.path] ? "seen" : ""}`}
          style={{ "--d": depth }}
          data-fpath={f.path}
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          onClick={toggle}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle())}
        >
          <Chev cls="chev-f" />
          <FileIcon path={f.path} />
          <span class="path">
            <i>{dir}</i>
            {name}
            {f.isNew && (
              <span class="pill green" style={{ height: "20px", marginLeft: "6px" }}>
                new
              </span>
            )}
            {f.deleted && (
              <span class="pill red" style={{ height: "20px", marginLeft: "6px" }}>
                deleted
              </span>
            )}
            {f.renamedFrom && (
              <span class="pill grey" style={{ height: "20px", marginLeft: "6px" }} title={f.renamedFrom}>
                renamed
              </span>
            )}
          </span>
          {n > 0 && (
            <span class="lbc" title="Review comments">
              <svg width="12" height="12" aria-hidden="true">
                <use href="#i-bot" />
              </svg>
              {n}
            </span>
          )}
          <span class="add">+{f.additions}</span>
          <span class="del">−{f.deletions}</span>
          <span class="dbar">
            <i style={{ width: `${(f.additions / sum) * 100}%`, background: "#12b76a" }} />
            <i style={{ width: `${(f.deletions / sum) * 100}%`, background: "#e5372b" }} />
          </span>
        </div>
        {isOpen && <DiffBox file={f} comments={byPath.get(f.path) ?? []} seen={!!viewed[f.path]} onSeen={(v) => setSeen(f.path, v)} actions={props.fileActions?.(f)} />}
      </Fragment>
    );
  };

  const dirNode = (d: DirNode, depth: number): ComponentChildren => (
    <details
      key={d.path}
      class="dir"
      style={{ "--d": depth }}
      open={!closedDirs[d.path]}
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        if (isOpen === !closedDirs[d.path]) return;
        setClosedDirs((c) => ({ ...c, [d.path]: !isOpen }));
      }}
    >
      <summary>
        <Chev cls="chev-i" size={14} />
        <Folder test={/(^|\/)(test|tests|__tests__|spec|e2e)(\/|$)|-e2e(\/|$)/.test(d.path)} />
        <span class="nm" title={d.path}>
          {d.name}
        </span>
        <span class="n">
          {d.count} {d.count === 1 ? "file" : "files"}
        </span>
        <span class="add">+{d.additions}</span>
        <span class="del">−{d.deletions}</span>
      </summary>
      {d.dirs.map((c) => dirNode(c, depth + 1))}
      {d.files.map((f) => fileRow(f, depth + 1))}
    </details>
  );

  return (
    <>
      <div class="files-h">
        <h2>{props.title ?? "Changed files"}</h2>
        <span class="time">
          {props.total ?? files.length} {(props.total ?? files.length) === 1 ? "file" : "files"}
        </span>
        <span class="grow" />
        <div class="seg">
          <button class={flat ? "" : "on"} onClick={() => setFlat(false)}>
            By folder
          </button>
          <button class={flat ? "on" : ""} onClick={() => setFlat(true)}>
            List
          </button>
        </div>
        <button class="link-btn" onClick={() => setAll(true)}>
          Expand all
        </button>
        <button class="link-btn" onClick={() => setAll(false)}>
          Collapse all
        </button>
        {props.viewedKey && (
          <span class="time">
            Viewed <b style={{ color: "var(--ink)" }}>{seen}</b> / {files.length}
          </span>
        )}
      </div>
      <div class={`ftree ${flat ? "flat" : ""}`}>
        {flat ? (
          sorted.map((f) => fileRow(f))
        ) : (
          <>
            {tree.dirs.map((d) => dirNode(d, 0))}
            {tree.files.map((f) => fileRow(f, 0))}
          </>
        )}
        {files.length === 0 && <div class="empty-box">No file changes</div>}
      </div>
      {props.footer}
    </>
  );
}

function DiffBox({ file, comments, seen, onSeen, actions }: { file: TreeFile; comments: InlineComment[]; seen: boolean; onSeen: (v: boolean) => void; actions?: ComponentChildren }) {
  const d = file.diff;
  const placed = new Set<string>();
  const at = (l: DiffLine) => comments.filter((c) => c.line !== undefined && (l.kind === "del" ? false : c.line === l.newNo) && !placed.has(c.id) && placed.add(c.id));
  return (
    <div class="diff">
      <div class="dh">
        <span class="code">{d?.hunks[0]?.header ?? file.path}</span>
        <span class="grow" />
        <label class="seen-t" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={seen} onChange={(e) => onSeen(e.currentTarget.checked)} /> Viewed
        </label>
        {actions}
      </div>
      <div class="db">
        {!d || d.binary ? (
          <div class="dl">
            <span class="ln" />
            <span class="ln" />
            <span class="sg" />
            <code style={{ whiteSpace: "normal", color: "var(--muted)", padding: "8px 0" }}>{file.note ?? (d?.binary ? "Binary file, no diff to show" : "No content changes")}</code>
          </div>
        ) : (
          d.hunks.map((h, hi) => (
            <Fragment key={hi}>
              {hi > 0 && (
                <div class="dl">
                  <span class="ln">⋯</span>
                  <span class="ln">⋯</span>
                  <span class="sg" />
                  <code style={{ color: "var(--muted)" }}>{h.header}</code>
                </div>
              )}
              {h.lines.map((l, li) =>
                l.kind === "note" ? null : (
                  <Fragment key={li}>
                    <div class={`dl ${l.kind === "add" ? "a" : l.kind === "del" ? "d" : ""}`}>
                      <span class="ln">{l.kind === "add" ? "" : l.oldNo}</span>
                      <span class="ln">{l.kind === "del" ? "" : l.newNo}</span>
                      <span class="sg">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                      <code>{l.text || " "}</code>
                    </div>
                    {at(l).map((c) => (
                      <InlineBox key={c.id} c={c} />
                    ))}
                  </Fragment>
                ),
              )}
            </Fragment>
          ))
        )}
        {comments
          .filter((c) => !placed.has(c.id))
          .map((c) => (
            <InlineBox key={c.id} c={c} />
          ))}
      </div>
    </div>
  );
}

function InlineBox({ c }: { c: InlineComment }) {
  return (
    <div class="dc" data-cid={c.id}>
      <div class="dc-in">
        <div class="meta">
          {c.bot && (
            <span class="lbr-i sm">
              <svg width="14" height="14" aria-hidden="true">
                <use href="#i-bot" />
              </svg>
            </span>
          )}
          <b>{c.author}</b>
          {c.kind && <span class={`pill ${c.kind.tone}`}>{c.kind.label}</span>}
          {c.line !== undefined && <span class="code">line {c.line}</span>}
          {c.when && <span class="time">{c.when}</span>}
        </div>
        <Markdown text={c.body} />
        {c.actions && <div style={{ display: "flex", gap: "12px", marginTop: "6px" }}>{c.actions}</div>}
      </div>
    </div>
  );
}
