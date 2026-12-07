// "Merge Request": my three MR lists (to review, assigned, created) and the selected MR's detail:
// approve state, pipeline, changed files with "viewed" marks and diffs, and discussions.

import { useEffect, useMemo, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { MergeRequestLists } from "../bindings/MergeRequestLists";
import type { MrDetail } from "../bindings/MrDetail";
import type { MrDiscussion } from "../bindings/MrDiscussion";
import type { MrFile } from "../bindings/MrFile";
import type { UiError } from "../bindings/UiError";
import { Ago, Avatar, EmptyBox, ErrorBox, Skeleton, SourceView, openExternal, pipelineMeta, useFocusRequest, usePersistentState } from "../components/common";
import { HunkRows } from "../components/DiffView";
import { Icon } from "../components/icons";
import { Dialog, Header, SyncPill, Tabs } from "../components/layout";
import { Markdown } from "../components/Markdown";
import { approvalText, fileDiff, filePath, jiraKeyOf, projectOf, roleText, viewedKey, waitingFor, type MrTab } from "../lib/mr";
import { board, refresh, toast } from "../store";

const TAB_NOTE: Record<MrTab, string> = {
  review: "MR mà người khác thêm bạn làm reviewer, chưa merge. Sắp theo: chờ bạn trước.",
  assigned: "MR đang giao cho bạn (assignee), chưa merge.",
  created: "MR bạn tạo, chưa merge.",
};
const PIPE_SHORT: Record<string, string> = { success: "Đạt", failed: "Lỗi", running: "Đang chạy", pending: "Đang chờ", none: "Chưa có" };
const TONE_PILL = { warn: "warn", ok: "ok", "": "" } as const;

function reload() {
  refresh(["mr"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function MergeRequests() {
  const b = board.value;
  const lists = b?.mr.data ?? undefined;
  const [tab, setTab] = usePersistentState<MrTab>("mr.tab", "review");
  const [selected, setSelected] = usePersistentState<string | null>("mr.selected", null);
  useFocusRequest("mr", (id) => {
    setSelected(id);
    const [p, i] = id.split(":").map(Number);
    const l = board.value?.mr.data;
    if (l) for (const t of ["review", "assigned", "created"] as MrTab[]) if (l[t].some((m) => m.projectId === p && m.iid === i)) setTab(t);
  });
  const waiting = lists ? lists.review.filter((m) => !m.approvedByMe).length : undefined;
  const subtitle = lists
    ? `${waiting} MR chờ bạn review · ${lists.assigned.length} MR giao cho bạn · ${lists.created.length} MR bạn tạo`
    : "MR bạn cần review, được giao và đã tạo";

  return (
    <>
      <Header
        title="Merge Request"
        subtitle={subtitle}
        right={<SyncPill sources={["mr"]} onRefresh={reload} />}
        tabs={
          <Tabs<MrTab>
            label="Nhóm MR"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "review", label: "Cần tôi review", count: waiting, tone: waiting ? "warn" : undefined },
              { id: "assigned", label: "Giao cho tôi", count: lists?.assigned.length },
              { id: "created", label: "Tôi tạo", count: lists?.created.length },
            ]}
          />
        }
      />
      <div class="content">
        <SourceView state={b?.mr} title="merge request" tokenTab="gitlab" onRetry={reload}>
          {(data: MergeRequestLists) => <MrBody lists={data} tab={tab} selected={selected} onSelect={setSelected} />}
        </SourceView>
      </div>
    </>
  );
}

const idOf = (m: Pick<MergeRequestItem, "projectId" | "iid">) => `${m.projectId}:${m.iid}`;

function MrBody({ lists, tab, selected, onSelect }: { lists: MergeRequestLists; tab: MrTab; selected: string | null; onSelect: (id: string) => void }) {
  const items = lists[tab];
  const current = items.find((m) => idOf(m) === selected) ?? items[0];
  return (
    <div class="split mr">
      <div class="pane">
        <p class="small muted mr-note">{TAB_NOTE[tab]}</p>
        <div class="list mr-list" role="list" aria-label="Danh sách MR">
          {items.length === 0 ? (
            <EmptyBox icon="check" title={tab === "review" ? "Không có MR nào chờ bạn review." : "Không có MR nào."} />
          ) : (
            items.map((m) => <MrRow key={idOf(m)} mr={m} tab={tab} selected={current === m} onSelect={() => onSelect(idOf(m))} />)
          )}
        </div>
      </div>
      <div class="pane">{current ? <MrDetailPane key={idOf(current)} mr={current} tab={tab} me={lists.me} /> : <EmptyBox icon="gitlab" title="Chọn một MR để xem chi tiết" />}</div>
    </div>
  );
}

function MrRow({ mr, tab, selected, onSelect }: { mr: MergeRequestItem; tab: MrTab; selected: boolean; onSelect: () => void }) {
  const wait = waitingFor(mr, tab);
  const who = mr.author?.name ?? projectOf(mr);
  return (
    <button class={`list-row mr-row ${selected ? "selected" : ""}`} role="listitem" aria-current={selected} onClick={onSelect}>
      <Avatar name={who} url={mr.author?.avatarUrl} size={30} />
      <div class="grow min0">
        <div class="mr-row-title">
          <span class="mono muted">!{mr.iid}</span> <span class="strong">{mr.title}</span>
        </div>
        <div class="small muted ellipsis">
          {who} · cập nhật <Ago iso={mr.updatedAt} />
        </div>
        <div class="list-meta">
          <span class={`pill ${TONE_PILL[wait.tone]}`}>{wait.text}</span>
          <span class="pill">{approvalText(mr)}</span>
          {mr.linearbOpen > 0 && <span class="pill purple">LinearB {mr.linearbOpen}</span>}
          {mr.pipeline?.status === "failed" && <span class="pill err">Pipeline lỗi</span>}
        </div>
      </div>
    </button>
  );
}

function useDetail(mr: MergeRequestItem) {
  const [detail, setDetail] = useState<MrDetail | undefined>();
  const [error, setError] = useState<UiError | undefined>();
  const load = () => {
    setError(undefined);
    api
      .mrDetail(mr.projectId, mr.iid)
      .then(setDetail)
      .catch((e) => setError(asUiError(e)));
  };
  useEffect(load, [mr.projectId, mr.iid, mr.headSha, mr.updatedAt]);
  return { detail, error, load };
}

function MrDetailPane({ mr: listed, tab, me }: { mr: MergeRequestItem; tab: MrTab; me: string }) {
  const { detail, error, load } = useDetail(listed);
  // The list item is the freshest approve state; the detail adds description, files and threads.
  const mr: MergeRequestItem = { ...(detail?.mr ?? listed), approvedByMe: listed.approvedByMe, approvals: listed.approvals };
  const [approving, setApproving] = useState(false);
  const [busy, setBusy] = useState(false);
  const jira = jiraKeyOf(mr);
  const wait = waitingFor(mr, tab);
  const author = mr.author?.name;

  const run = async (label: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await f();
      if (ok) toast(ok, "ok");
      load();
    } catch (e) {
      const err = asUiError(e);
      toast(err.message || `${label} thất bại`, "error");
      if (err.kind === "conflict") load();
    } finally {
      setBusy(false);
    }
  };

  const openIde = () =>
    run("Mở trong IDE", async () => {
      const dir = await api.mrOpenInIde(mr.projectId, mr.iid);
      toast(`Đã mở ${dir}`, "ok");
    });

  return (
    <div class="detail-pad stack-16">
      <div class="stack-8">
        <div class="crumbs small mono">
          <span class="muted">{projectOf(mr)}</span>
          {jira && (
            <>
              <span class="muted">·</span>
              <span class="accent-fg">{jira}</span>
            </>
          )}
        </div>
        <h2 class="detail-title">
          !{mr.iid} · {mr.title}
        </h2>
        <div class="row wrap small">
          {author && <Avatar name={author} url={mr.author?.avatarUrl} size={20} />}
          <span>
            {author && <strong>{author}</strong>} {tab === "review" ? "nhờ bạn review · " : ""}muốn merge
          </span>
          <code class="mono">{mr.sourceBranch}</code>
          <Icon name="arrowRight" size={13} class="muted" />
          <code class="mono">{mr.targetBranch}</code>
        </div>
      </div>

      <div class="card mr-actions">
        <span class={`pill ${tab === "review" ? "warn" : "accent"}`}>{roleText(mr, tab)}</span>
        <span class="small muted grow">{wait.text}</span>
        {tab === "review" &&
          (mr.approvedByMe ? (
            <button class="btn secondary" disabled={busy} onClick={() => run("Bỏ approve", () => api.mrUnapprove(mr.projectId, mr.iid).then(reload), "Đã bỏ approve")}>
              Bỏ approve
            </button>
          ) : (
            <button class="btn ok" disabled={busy || mr.draft} title={mr.draft ? "MR đang là Draft" : undefined} onClick={() => setApproving(true)}>
              Approve…
            </button>
          ))}
        <button class="btn secondary" disabled={busy} onClick={openIde}>
          Mở trong IDE
        </button>
        <button class="btn secondary" onClick={() => openExternal(mr.url)}>
          <Icon name="gitlab" size={15} /> GitLab <Icon name="external" size={13} />
        </button>
      </div>

      <div class="stat-grid mr-stats">
        <div class="card stat">
          <div class="stat-label">Approve</div>
          <div class="stat-value big">{mr.approvals.required ? `${mr.approvals.approvedBy.length} / ${mr.approvals.required}` : mr.approvals.approvedBy.length}</div>
          <div class="small muted">{mr.approvals.approvedBy.length ? mr.approvals.approvedBy.map((u) => (u.username === me ? "bạn" : u.name)).join(", ") + " ✓" : "Chưa ai approve"}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Pipeline</div>
          <div class={`stat-value big ${mr.pipeline?.status === "success" ? "ok-fg" : mr.pipeline?.status === "failed" ? "error-fg" : ""}`}>{PIPE_SHORT[mr.pipeline?.status ?? "none"] ?? pipelineMeta(mr.pipeline?.status ?? "none").label}</div>
          <div class="small muted">{mr.pipeline ? mr.pipeline.rawStatus : "—"}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Thay đổi</div>
          <div class="stat-value big">{mr.changes ? `${mr.changes.files} file` : "…"}</div>
          <div class="small">
            {mr.changes && (
              <>
                <span class="ok-fg">+{mr.changes.additions}</span> <span class="error-fg">−{mr.changes.deletions}</span>
              </>
            )}
          </div>
        </div>
        <div class="card stat">
          <div class="stat-label">Thread chưa resolve</div>
          <div class={`stat-value big ${mr.unresolvedThreads ? "warn-fg" : ""}`}>{mr.unresolvedThreads}</div>
          <div class="small muted">{detail ? threadOwners(detail.discussions) : mr.linearbOpen ? `${mr.linearbOpen} LinearB` : ""}</div>
        </div>
      </div>

      {error ? (
        <ErrorBox error={error} onRetry={load} tokenTab="gitlab" />
      ) : !detail ? (
        <Skeleton rows={4} label="Đang tải chi tiết MR" />
      ) : (
        <>
          {detail.description.trim() && (
            <section class="card card-pad" aria-label="Mô tả">
              <Markdown class="small" text={detail.description} />
            </section>
          )}
          <FilesCard mr={mr} detail={detail} />
          <Discussions mr={mr} detail={detail} run={run} busy={busy} />
        </>
      )}

      {approving && (
        <ApproveDialog
          mr={mr}
          onClose={() => setApproving(false)}
          onApprove={(comment) =>
            run(
              "Approve",
              async () => {
                setApproving(false);
                await api.mrApprove(mr.projectId, mr.iid, mr.headSha, comment.trim() || null);
                reload();
              },
              `Đã approve !${mr.iid}`,
            )
          }
        />
      )}
    </div>
  );
}

function threadOwners(ds: MrDiscussion[]): string {
  const open = ds.filter((d) => d.resolvable && !d.resolved);
  const by = new Map<string, number>();
  for (const d of open) {
    const name = d.notes[0]?.author.name ?? "?";
    by.set(name, (by.get(name) ?? 0) + 1);
  }
  return [...by].map(([n, c]) => `${c} của ${n}`).join(" · ") || "Không còn thread mở";
}

function FilesCard({ mr, detail }: { mr: MergeRequestItem; detail: MrDetail }) {
  const key = viewedKey(mr);
  const [viewed, setViewed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}");
    } catch {
      return {};
    }
  });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggleViewed = (path: string) => {
    const next = { ...viewed, [path]: !viewed[path] };
    setViewed(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const done = detail.files.filter((f) => viewed[filePath(f)]).length;
  const total = mr.changes?.files ?? detail.files.length;

  return (
    <section class="card" aria-labelledby="mr-files-h">
      <div class="card-head">
        <h3 id="mr-files-h" class="card-title grow">
          File thay đổi
        </h3>
        <span class="small muted">
          Đã xem {done} / {total}
        </span>
      </div>
      <ul class="plain mr-files">
        {detail.files.map((f) => {
          const path = filePath(f);
          return (
            <li key={path}>
              <div class="mr-file">
                <input type="checkbox" checked={!!viewed[path]} aria-label={`Đã xem ${path}`} onChange={() => toggleViewed(path)} />
                <button class="link-plain mono grow min0 ellipsis left" aria-expanded={!!open[path]} onClick={() => setOpen({ ...open, [path]: !open[path] })}>
                  <Icon name={open[path] ? "chevronDown" : "chevronRight"} size={13} class="muted" /> {path}
                  {f.newFile && <span class="pill ok tiny-pill">mới</span>}
                  {f.deletedFile && <span class="pill err tiny-pill">xóa</span>}
                  {f.renamedFile && <span class="pill tiny-pill">đổi tên</span>}
                </button>
                <span class="small ok-fg num">+{f.additions}</span>
                <span class="small error-fg num">−{f.deletions}</span>
                <ChangeBar file={f} />
              </div>
              {open[path] && <FileDiff mr={mr} file={f} />}
            </li>
          );
        })}
      </ul>
      {detail.filesTruncated && (
        <p class="small muted card-pad">
          Chỉ hiện {detail.files.length} file đầu.{" "}
          <button class="link-btn small" onClick={() => openExternal(`${mr.url}/diffs`)}>
            Xem đủ trên GitLab
          </button>
        </p>
      )}
    </section>
  );
}

function ChangeBar({ file }: { file: MrFile }) {
  const total = file.additions + file.deletions || 1;
  return (
    <span class="change-bar" aria-hidden="true">
      <span class="add" style={{ width: `${(file.additions / total) * 100}%` }} />
      <span class="del" style={{ width: `${(file.deletions / total) * 100}%` }} />
    </span>
  );
}

function FileDiff({ mr, file }: { mr: MergeRequestItem; file: MrFile }) {
  const parsed = useMemo(() => (file.tooLarge || file.collapsed || !file.diff ? undefined : fileDiff(file)), [file]);
  if (!parsed)
    return (
      <p class="small muted mr-diff-note">
        {file.tooLarge || file.collapsed ? "File quá lớn để hiện ở đây. " : "Không có thay đổi nội dung. "}
        <button class="link-btn small" onClick={() => openExternal(`${mr.url}/diffs`)}>
          Mở trên GitLab
        </button>
      </p>
    );
  return (
    <div class="diff-body mr-diff">
      <table class="diff-table">
        <tbody>
          {parsed.hunks.map((h, i) => (
            <HunkRows key={i} hunk={h} notes={[]} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Discussions({ mr, detail, run, busy }: { mr: MergeRequestItem; detail: MrDetail; run: (label: string, f: () => Promise<unknown>, ok?: string) => Promise<void>; busy: boolean }) {
  const [comment, setComment] = useState("");
  const shown = detail.discussions.filter((d) => d.notes.some((n) => !n.system));
  return (
    <section class="card" aria-labelledby="mr-disc-h">
      <div class="card-head">
        <h3 id="mr-disc-h" class="card-title grow">
          Thảo luận
        </h3>
        <span class="small muted">{shown.length} thread</span>
      </div>
      {shown.length === 0 && <p class="small muted card-pad">Chưa có thảo luận nào.</p>}
      {shown.map((d) => (
        <Thread key={d.id} mr={mr} d={d} run={run} busy={busy} />
      ))}
      <div class="card-pad stack-8 mr-new-comment">
        <textarea class="input" rows={3} placeholder="Viết bình luận cho MR…" aria-label="Bình luận mới" value={comment} onInput={(e) => setComment(e.currentTarget.value)} />
        <div class="row">
          <span class="grow" />
          <button
            class="btn"
            disabled={busy || !comment.trim()}
            onClick={() =>
              run(
                "Gửi bình luận",
                async () => {
                  await api.mrComment(mr.projectId, mr.iid, comment.trim());
                  setComment("");
                },
                "Đã gửi bình luận",
              )
            }
          >
            Bình luận
          </button>
        </div>
      </div>
    </section>
  );
}

function Thread({ mr, d, run, busy }: { mr: MergeRequestItem; d: MrDiscussion; run: (label: string, f: () => Promise<unknown>, ok?: string) => Promise<void>; busy: boolean }) {
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const notes = d.notes.filter((n) => !n.system);
  const where = d.path ? `${d.path.split("/").pop()}${d.line ? `:${d.line}` : ""}` : undefined;
  return (
    <div class={`mr-thread ${d.resolved ? "resolved" : ""}`}>
      {notes.map((n, i) => (
        <div key={n.id} class={`mr-note-row ${i ? "reply" : ""}`}>
          <Avatar name={n.author.name} url={n.author.avatarUrl} size={i ? 22 : 30} />
          <div class="grow min0">
            <div class="row wrap small">
              <strong>{n.author.name}</strong>
              {i === 0 && where && (
                <code class="mono muted" title={d.path}>
                  {where}
                </code>
              )}
              <span class="muted">
                <Ago iso={n.createdAt} />
              </span>
              {i === 0 && d.resolvable && <span class={`pill ${d.resolved ? "ok" : "warn"}`}>{d.resolved ? "Đã resolve" : "Chưa resolve"}</span>}
            </div>
            <Markdown class="mr-note-body" text={n.body} />
          </div>
        </div>
      ))}
      <div class="mr-thread-actions">
        {!replying && (
          <button class="link-btn small" onClick={() => setReplying(true)}>
            Trả lời
          </button>
        )}
        {d.resolvable && !d.resolved && (
          <button class="link-btn small" disabled={busy} onClick={() => run("Resolve", () => api.mrResolve(mr.projectId, mr.iid, d.id), "Đã resolve thread")}>
            Resolve
          </button>
        )}
      </div>
      {replying && (
        <div class="stack-8 mr-reply">
          <textarea class="input" rows={2} placeholder="Trả lời…" aria-label="Trả lời thread" value={text} onInput={(e) => setText(e.currentTarget.value)} />
          <div class="row">
            <span class="grow" />
            <button class="btn ghost" onClick={() => setReplying(false)}>
              Hủy
            </button>
            <button
              class="btn"
              disabled={busy || !text.trim()}
              onClick={() =>
                run(
                  "Trả lời",
                  async () => {
                    await api.mrReply(mr.projectId, mr.iid, d.id, text.trim());
                    setText("");
                    setReplying(false);
                  },
                  "Đã trả lời",
                )
              }
            >
              Gửi
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ApproveDialog({ mr, onClose, onApprove }: { mr: MergeRequestItem; onClose: () => void; onApprove: (comment: string) => void }) {
  const [comment, setComment] = useState("");
  return (
    <Dialog
      title={`Approve !${mr.iid}`}
      onClose={onClose}
      footer={
        <>
          <button class="btn ghost" onClick={onClose}>
            Hủy
          </button>
          <button class="btn ok" onClick={() => onApprove(comment)}>
            Approve
          </button>
        </>
      }
    >
      <div class="stack-12">
        <p class="small">
          Approve <strong>{mr.title}</strong> ở commit <code class="mono">{mr.headSha.slice(0, 8)}</code>. Nếu có commit mới trước khi gửi, tg-dock sẽ dừng và tải lại.
        </p>
        <label class="stack-8">
          <span class="small muted">Bình luận kèm theo (không bắt buộc)</span>
          <textarea class="input" rows={3} value={comment} onInput={(e) => setComment(e.currentTarget.value)} placeholder="LGTM" />
        </label>
      </div>
    </Dialog>
  );
}
