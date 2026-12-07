// The agent's diff, file by file: file index, collapsible files, old/new line numbers, and review
// comments shown under the line they were left on. Used by Review LinearB and the MR detail.

import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import type { ReviewThread } from "../bindings/ReviewThread";
import { diffPath, parseUnifiedDiff, type DiffFile, type DiffHunk } from "../lib/diff";
import { copyText, IconButton } from "./common";
import { Icon } from "./icons";
import { Markdown } from "./Markdown";

export function DiffView({ diff, titleId, title = "Thay đổi của agent", notesFor }: { diff: string; titleId: string; title?: string; notesFor?: (path: string) => ReviewThread[] }) {
  const files = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);
  const allCollapsed = files.length > 0 && files.every((f) => collapsed[diffPath(f)]);

  return (
    <>
      <div class="section-head">
        <h2 id={titleId}>{title}</h2>
        <span class="count">{files.length} file</span>
        <span class="diff-stat">
          <span class="ok-fg">+{additions}</span> <span class="error-fg">−{deletions}</span>
        </span>
        <span class="grow" />
        <button class="link-btn small" onClick={() => setCollapsed(allCollapsed ? {} : Object.fromEntries(files.map((f) => [diffPath(f), true])))}>
          {allCollapsed ? "Mở tất cả" : "Thu gọn tất cả"}
        </button>
      </div>

      {files.length > 1 && (
        <ul class="file-index">
          {files.map((f, i) => (
            <li key={i}>
              <button class="file-link" onClick={() => document.getElementById(`file-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                <FileStatus file={f} />
                <span class="mono ellipsis">{diffPath(f)}</span>
                <span class="grow" />
                <ChangeBar file={f} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {files.map((f, i) => {
        const path = diffPath(f);
        const isCollapsed = !!collapsed[path];
        const notes = notesFor?.(path) ?? [];
        return (
          <article class="diff-file" id={`file-${i}`} key={`${path}-${i}`}>
            <header class="diff-file-head">
              <button
                class="tree-toggle"
                aria-label={`${isCollapsed ? "Mở" : "Thu gọn"} ${path}`}
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed({ ...collapsed, [path]: !isCollapsed })}
              >
                <Icon name={isCollapsed ? "chevronRight" : "chevronDown"} size={12} />
              </button>
              <FileStatus file={f} />
              <span class="mono ellipsis diff-path" title={path}>
                {f.status === "renamed" ? `${f.oldPath} → ${f.newPath}` : path}
              </span>
              {notes.length > 0 && (
                <span class="pill" title={notes.map((n) => `@${n.author}: ${n.body}`).join("\n\n")}>
                  {notes.length} comment
                </span>
              )}
              <span class="grow" />
              <span class="diff-stat small">
                <span class="ok-fg">+{f.additions}</span> <span class="error-fg">−{f.deletions}</span>
              </span>
              <IconButton icon="copy" label={`Copy đường dẫn ${path}`} onClick={() => copyText(path)} />
            </header>
            {!isCollapsed &&
              (f.binary ? (
                <p class="muted small pad-10">File nhị phân, không hiển thị diff.</p>
              ) : f.hunks.length === 0 ? (
                <p class="muted small pad-10">{f.status === "renamed" ? "Chỉ đổi tên, nội dung không đổi." : "Không có thay đổi nội dung."}</p>
              ) : (
                <div class="diff-body">
                  <table class="diff-table">
                    <tbody>
                      {f.hunks.map((h, hi) => (
                        <HunkRows key={hi} hunk={h} notes={notes} />
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
          </article>
        );
      })}
    </>
  );
}

const FILE_STATUS: Record<DiffFile["status"], { letter: string; label: string; cls: string }> = {
  modified: { letter: "M", label: "Sửa", cls: "fs-mod" },
  added: { letter: "A", label: "Thêm mới", cls: "fs-add" },
  deleted: { letter: "D", label: "Xóa", cls: "fs-del" },
  renamed: { letter: "R", label: "Đổi tên", cls: "fs-ren" },
};

function FileStatus({ file }: { file: DiffFile }) {
  const s = FILE_STATUS[file.status];
  return (
    <span class={`file-status ${s.cls}`} title={s.label}>
      {s.letter}
    </span>
  );
}

/** Five blocks showing the share of added and deleted lines. */
function ChangeBar({ file }: { file: DiffFile }) {
  const total = file.additions + file.deletions;
  const add = total ? Math.round((file.additions / total) * 5) : 0;
  const del = total ? 5 - add : 0;
  return (
    <span class="change-bar" title={`+${file.additions} −${file.deletions}`}>
      <span class="small">
        <span class="ok-fg">+{file.additions}</span> <span class="error-fg">−{file.deletions}</span>
      </span>
      <span class="cb-blocks" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} class={`cb ${i < add ? "cb-add" : i < add + del ? "cb-del" : ""}`} />
        ))}
      </span>
    </span>
  );
}

export function HunkRows({ hunk, notes }: { hunk: DiffHunk; notes: ReviewThread[] }) {
  return (
    <>
      <tr class="dr hunk">
        <td class="ln" colSpan={2} />
        <td class="code">
          {hunk.header.match(/^@@[^@]*@@/)?.[0]} <span class="muted">{hunk.context}</span>
        </td>
      </tr>
      {hunk.lines.map((l, i) => {
        // The reviewer's comment shown under the line it was left on.
        const note = l.kind !== "del" && l.newNo !== undefined ? notes.find((n) => n.line === l.newNo) : undefined;
        return (
          <Fragment key={i}>
            <tr class={`dr ${l.kind}`}>
              <td class="ln">{l.oldNo ?? ""}</td>
              <td class="ln">{l.newNo ?? ""}</td>
              <td class="code">
                <span class="sign" aria-hidden="true">
                  {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                </span>
                {l.text || " "}
              </td>
            </tr>
            {note && (
              <tr class="dr inline-note">
                <td class="ln" colSpan={2} />
                <td>
                  <div class="note-card">
                    <span class="avatar" aria-hidden="true">
                      {note.author.slice(0, 1).toUpperCase()}
                    </span>
                    <div class="min0">
                      <strong class="small">@{note.author}</strong>
                      <Markdown class="small note-body" text={note.body} />
                    </div>
                  </div>
                </td>
              </tr>
            )}
          </Fragment>
        );
      })}
    </>
  );
}
