// "Review LinearB": my MRs with unresolved LinearB comments, picked one by one for the AI to fix in
// its own worktree; then the run screen (log, agent summary, staged diff) and the push dialog.

import { useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { AgentKind } from "../bindings/AgentKind";
import type { LinearbData } from "../bindings/LinearbData";
import type { LinearbMr } from "../bindings/LinearbMr";
import type { ReviewRun } from "../bindings/ReviewRun";
import type { ReviewThread } from "../bindings/ReviewThread";
import { Ago, EmptyBox, ErrorBox, PipelineBadge, SourceView, goSettings, openExternal, useFocusRequest, usePersistentState } from "../components/common";
import { DiffView } from "../components/DiffView";
import { Icon } from "../components/icons";
import { Dialog, Header, SyncPill } from "../components/layout";
import { Markdown } from "../components/Markdown";
import { jiraKeyOf, projectOf } from "../lib/mr";
import {
  STATUS_LABEL,
  STATUS_TONE,
  activeRunOf,
  defaultMessage,
  groupByProject,
  hasRepo,
  isFinished,
  logSteps,
  mrKey,
  sortThreads,
  statTotals,
  stepOf,
  threadKind,
  type Step,
} from "../lib/review";
import { board, refresh, reviewRuns, settings, toast } from "../store";

const AGENT_LABEL: Record<AgentKind, string> = { claude: "Claude Code", kiro: "Kiro" };

function reload() {
  refresh(["linearb"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function Review() {
  const b = board.value;
  const data = b?.linearb.data ?? undefined;
  const [selected, setSelected] = usePersistentState<string | null>("review.selected", null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  // "projectId:iid" selects an MR; "run:<id>" (notifications, tray) opens that run.
  useFocusRequest("review", (id) => {
    if (id.startsWith("run:")) {
      const run = reviewRuns.value.find((r) => r.id === id.slice(4));
      if (run) {
        setSelected(mrKey(run));
        setOpenRun(run.id);
        return;
      }
    }
    setSelected(id);
    setOpenRun(null);
  });

  const run = openRun ? reviewRuns.value.find((r) => r.id === openRun) : undefined;
  if (run) return <RunView run={run} data={data} onBack={() => setOpenRun(null)} />;

  const comments = data?.items.reduce((n, i) => n + i.threads.length, 0) ?? 0;
  const subtitle = data ? `${comments} comment chưa resolve · ${data.items.length} MR · chọn comment để AI sửa` : "Comment chưa resolve của bot LinearB trên MR của bạn";
  return (
    <>
      <Header
        title="Review LinearB"
        subtitle={subtitle}
        right={
          <div class="row">
            {data && (
              <span class="bot-chip mono" title="Bot LinearB (đổi trong Cài đặt)">
                <Icon name="bot" size={14} />
                {data.bot}
              </span>
            )}
            <SyncPill sources={["linearb"]} onRefresh={reload} />
          </div>
        }
      />
      <div class="content">
        <SourceView state={b?.linearb} title="comment LinearB" tokenTab="gitlab" onRetry={reload}>
          {(d: LinearbData) => <ListBody data={d} selected={selected} onSelect={setSelected} onOpenRun={setOpenRun} />}
        </SourceView>
      </div>
    </>
  );
}

// ---------- list ----------

function ListBody({ data, selected, onSelect, onOpenRun }: { data: LinearbData; selected: string | null; onSelect: (id: string) => void; onOpenRun: (id: string) => void }) {
  const repos = settings.value?.config.repos ?? [];
  const groups = groupByProject(data);
  const current = data.items.find((i) => mrKey(i.mr) === selected) ?? data.items[0];
  if (data.items.length === 0)
    return (
      <EmptyBox icon="check" title="Không còn comment LinearB nào chưa resolve.">
        <p class="small muted">Chỉ hiện MR của bạn (tác giả hoặc được giao) có comment chưa resolve của bot {data.bot}.</p>
      </EmptyBox>
    );
  return (
    <div class="split review">
      <div class="pane review-list-pane">
        <div class="review-groups grow">
          {groups.map((g) => (
            <section key={g.project} aria-label={g.project}>
              <h3 class="review-group small muted">{g.project}</h3>
              <div class="list" role="list">
                {g.items.map((item) => (
                  <MrRow key={mrKey(item.mr)} item={item} repo={hasRepo(repos, g.project)} selected={item === current} onSelect={() => onSelect(mrKey(item.mr))} />
                ))}
              </div>
            </section>
          ))}
        </div>
        <p class="small muted review-list-note">Chỉ hiện MR của bạn (tác giả hoặc được giao) có comment chưa resolve của bot LinearB.</p>
      </div>
      <div class="pane review-detail-pane">{current && <MrPane key={mrKey(current.mr)} item={current} onOpenRun={onOpenRun} />}</div>
    </div>
  );
}

function MrRow({ item, repo, selected, onSelect }: { item: LinearbMr; repo: boolean; selected: boolean; onSelect: () => void }) {
  const { mr } = item;
  const jira = jiraKeyOf(mr);
  const newest = item.threads.map((t) => t.createdAt).sort().pop();
  const run = activeRunOf(reviewRuns.value, mr.projectId, mr.iid);
  return (
    <button class={`list-row review-row ${selected ? "selected" : ""}`} role="listitem" aria-current={selected} onClick={onSelect}>
      <div class="grow min0">
        <div class="review-row-title">
          <span class="mono">!{mr.iid}</span> <span class="strong">{mr.title.replace(/^[A-Z][A-Z0-9]+-\d+\s*/, "")}</span>
        </div>
        <div class={`small ellipsis ${repo ? "muted" : "warn-fg"}`}>
          {jira ? `${jira} · ` : ""}
          {!repo ? "chưa khai báo repo trên máy" : item.error ? "không đọc được comment" : newest ? <>LinearB comment <Ago iso={newest} /></> : ""}
        </div>
        {run && <span class={`pill ${STATUS_TONE[run.status]} review-row-run`}>AI: {STATUS_LABEL[run.status]}</span>}
      </div>
      <span class={`count-dot ${selected ? "on" : ""}`}>{item.threads.length}</span>
    </button>
  );
}

function MrPane({ item, onOpenRun }: { item: LinearbMr; onOpenRun: (id: string) => void }) {
  const { mr } = item;
  const cfg = settings.value?.config;
  const project = projectOf(mr);
  const repo = cfg?.repos.find((r) => r.project.toLowerCase() === project.toLowerCase());
  const threads = sortThreads(item.threads);
  const [picked, setPicked] = useState<string[]>(() => threads.map((t) => t.id));
  const [agent, setAgent] = useState<AgentKind>(cfg?.agent.default ?? "claude");
  const models = cfg?.agent.claude.models.length ? cfg.agent.claude.models : [cfg?.agent.claude.model ?? "sonnet"];
  const [model, setModel] = useState(cfg?.agent.claude.model || models[0]);
  const [busy, setBusy] = useState(false);
  const run = activeRunOf(reviewRuns.value, mr.projectId, mr.iid);
  const allPicked = threads.length > 0 && picked.length === threads.length;
  const canRun = !!repo && !run && !busy;

  const start = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const created = await api.reviewStart({ projectId: mr.projectId, mrIid: mr.iid, discussionIds: ids, agent, model: agent === "claude" ? model : undefined });
      reviewRuns.value = [...reviewRuns.value.filter((r) => r.id !== created.id), created];
      onOpenRun(created.id);
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  return (
    <div class="review-detail">
      <div class="review-scroll">
        <div class="review-head stack-8">
          <div class="row wrap">
            <h2 class="detail-title">
              !{mr.iid} · {mr.title.replace(/^[A-Z][A-Z0-9]+-\d+\s*/, "")}
            </h2>
            <button class="link-btn row-inline" onClick={() => openExternal(mr.url)}>
              <Icon name="gitlab" size={14} /> Mở trên GitLab
            </button>
          </div>
          <div class="row wrap small">
            <code class="mono">{mr.sourceBranch}</code>
            <Icon name="arrowRight" size={13} class="muted" />
            <code class="mono">{mr.targetBranch}</code>
            <PipelineBadge pipeline={mr.pipeline} />
            {repo ? (
              <span class="muted row-inline">
                <Icon name="check" size={13} class="ok-fg" /> Repo trên máy: <code class="mono">{repo.path}</code>
              </span>
            ) : (
              <span class="warn-fg row-inline">
                <Icon name="warning" size={13} /> Chưa khai báo repo trên máy cho {project}.{" "}
                <button class="link-btn" onClick={() => goSettings("repos")}>
                  Khai báo trong Cài đặt
                </button>
              </span>
            )}
          </div>
        </div>

        <div class="review-body stack-12">
          {run && (
            <div class={`callout review-banner tone-${STATUS_TONE[run.status] || "neutral"}`} role="status">
              <Icon name={run.status === "awaiting_approval" ? "warning" : "bot"} size={16} />
              <span class="grow">
                Phiên AI sửa {run.discussionIds.length} comment: <strong>{STATUS_LABEL[run.status]}</strong>
              </span>
              <button class="btn small" onClick={() => onOpenRun(run.id)}>
                Mở
              </button>
            </div>
          )}
          {item.error && <ErrorBox error={item.error} onRetry={reload} tokenTab="gitlab" />}

          <div class="row review-pick-all">
            <label class="check">
              <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? [] : threads.map((t) => t.id))} />
              Chọn tất cả
            </label>
            <span class="grow" />
            <span class="small muted">Sắp theo file</span>
          </div>

          {threads.map((t) => (
            <ThreadCard key={t.id} mr={item} thread={t} picked={picked.includes(t.id)} onToggle={() => toggle(t.id)} canRun={canRun} onFix={() => start([t.id])} />
          ))}
        </div>
      </div>

      <div class="review-foot" role="region" aria-label="Chạy AI sửa">
        <label class="row-inline small muted">
          Agent
          <select class="input auto" value={agent} onChange={(e) => setAgent(e.currentTarget.value as AgentKind)}>
            <option value="claude">{AGENT_LABEL.claude}</option>
            <option value="kiro">{AGENT_LABEL.kiro}</option>
          </select>
        </label>
        <label class="row-inline small muted">
          Model
          <select class="input auto" value={model} disabled={agent !== "claude"} onChange={(e) => setModel(e.currentTarget.value)}>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <span class="small muted review-foot-note">Sửa trong worktree riêng · cùng 1 commit · bạn duyệt diff trước khi push</span>
        <span class="grow" />
        <span class="strong nowrap">
          Đã chọn {picked.length} / {threads.length}
        </span>
        <button
          class="btn purple"
          disabled={!canRun || picked.length === 0}
          title={!repo ? "Chưa khai báo repo trên máy" : run ? "MR này đang có một phiên AI sửa" : undefined}
          onClick={() => start(threads.filter((t) => picked.includes(t.id)).map((t) => t.id))}
        >
          <Icon name="sparkle" size={14} /> {busy ? "Đang bắt đầu…" : `AI sửa ${picked.length} comment`}
        </button>
      </div>
    </div>
  );
}

function ThreadCard({ mr, thread, picked, onToggle, canRun, onFix }: { mr: LinearbMr; thread: ReviewThread; picked: boolean; onToggle: () => void; canRun: boolean; onFix: () => void }) {
  const kind = threadKind(thread.body);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const where = thread.path ? `${thread.path}${thread.line ? `:${thread.line}` : ""}` : "Comment chung";

  const act = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await f();
      toast(ok, "ok");
      reload();
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article class={`card thread-card ${picked ? "picked" : ""}`}>
      <input type="checkbox" class="thread-check" aria-label={`Chọn comment ${where}`} checked={picked} onChange={onToggle} />
      <div class="grow min0 stack-8">
        <div class="row wrap small">
          <span class="bot-avatar" aria-hidden="true">
            <Icon name="bot" size={13} />
          </span>
          {kind && <span class={`pill ${kind.tone}`}>{kind.label}</span>}
          <span class="mono">{where}</span>
          <span class="muted">
            <Ago iso={thread.createdAt} />
          </span>
          {thread.replies > 0 && <span class="muted">· {thread.replies} trả lời</span>}
        </div>
        <Markdown class="thread-body" text={thread.body} />
        {replying ? (
          <div class="stack-8">
            <textarea class="input" rows={3} placeholder="Trả lời comment…" value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <div class="row">
              <button
                class="btn small"
                disabled={busy || !text.trim()}
                onClick={() =>
                  act(async () => {
                    await api.mrReply(mr.mr.projectId, mr.mr.iid, thread.id, text.trim());
                    setReplying(false);
                    setText("");
                  }, "Đã gửi trả lời")
                }
              >
                Gửi
              </button>
              <button class="btn small secondary" onClick={() => setReplying(false)}>
                Hủy
              </button>
            </div>
          </div>
        ) : (
          <div class="row thread-actions">
            <button class="btn small secondary purple-outline" disabled={!canRun} onClick={onFix}>
              AI sửa comment này
            </button>
            <button class="btn small ghost" onClick={() => setReplying(true)}>
              Trả lời…
            </button>
            <button class="btn small ghost" disabled={busy} onClick={() => act(() => api.mrResolve(mr.mr.projectId, mr.mr.iid, thread.id), "Đã resolve comment")}>
              Resolve, không sửa
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

// ---------- run ----------

const STEPS: { id: Step; label: string }[] = [
  { id: "pick", label: "Chọn comment" },
  { id: "fix", label: "AI đã sửa" },
  { id: "push", label: "Duyệt & push" },
];

function Stepper({ run }: { run: ReviewRun }) {
  const { step, done } = stepOf(run.status);
  return (
    <ol class="stepper" aria-label="Các bước">
      {STEPS.map((s, i) => {
        const isDone = done.includes(s.id);
        return (
          <li key={s.id} class={`${isDone ? "done" : ""} ${s.id === step && !isDone ? "current" : ""}`} aria-current={s.id === step ? "step" : undefined}>
            {i > 0 && <span class="stepper-sep" aria-hidden="true" />}
            {isDone && s.id === "pick" && <Icon name="check" size={13} />}
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}

function RunView({ run, data, onBack }: { run: ReviewRun; data: LinearbData | undefined; onBack: () => void }) {
  const cfg = settings.value?.config;
  const [pushOpen, setPushOpen] = useState(false);
  const [redoOpen, setRedoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const project = run.mrReference?.split("!")[0] ?? "";
  const item = data?.items.find((i) => i.mr.projectId === run.projectId && i.mr.iid === run.mrIid);
  const threads = (item?.threads ?? []).filter((t) => run.discussionIds.includes(t.id));
  const n = run.discussionIds.length;

  const act = async (f: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try {
      await f();
      after?.();
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const close = () => act(() => api.reviewDismiss(run.id), onBack);

  return (
    <>
      <header class="header">
        <div class="header-top" data-tauri-drag-region>
          <button class="icon-btn bordered" aria-label="Quay lại Review LinearB" title="Quay lại" onClick={onBack}>
            <Icon name="chevronRight" size={15} class="flip" />
          </button>
          <div class="grow min0">
            <h1>AI sửa {n} comment LinearB</h1>
            <p class="header-sub ellipsis">
              Review LinearB › !{run.mrIid} · {project}
              {run.sourceBranch ? ` · ${run.sourceBranch}` : ""}
            </p>
          </div>
          <Stepper run={run} />
        </div>
      </header>
      <div class="content run-content">
        <div class="run-grid">
          <aside class="run-side stack-12" aria-label="Lần chạy">
            <div class="row">
              <h2 class="section-title grow">Lần chạy</h2>
              <span class={`pill ${STATUS_TONE[run.status]}`}>{STATUS_LABEL[run.status]}</span>
            </div>
            <ol class="run-log">
              {logSteps(run).map((s, i) => (
                <li key={i} class={`run-step ${s.state}`}>
                  <Icon name={s.state === "active" ? "running" : s.state === "error" ? "cross" : "check"} size={14} class={s.state === "active" ? "spin accent-fg" : s.state === "error" ? "error-fg" : "ok-fg"} />
                  <span class="min0">{s.message}</span>
                </li>
              ))}
            </ol>
            <p class="small muted">
              {AGENT_LABEL[run.agent]}
              {run.model ? ` · ${run.model}` : ""} · bắt đầu <Ago iso={run.createdAt} />
            </p>
            {run.error && (
              <div class="alert run-error" role="alert">
                <Icon name="cross" size={16} class="error-fg" />
                <p class="grow small">{run.error}</p>
              </div>
            )}
            {run.summary && (
              <div class="card run-summary">
                <p class="strong">Agent tóm tắt</p>
                <Markdown class="small" text={run.summary} />
              </div>
            )}
            {run.commitSha && (
              <p class="small">
                <Icon name="check" size={13} class="ok-fg" /> Đã push <code class="mono">{run.commitSha}</code> lên <code class="mono">{run.sourceBranch}</code>.
                {run.resolvedIds.length > 0 && ` Đã resolve ${run.resolvedIds.length} comment.`}
              </p>
            )}
            <div class="card run-rules small muted">
              Agent không được commit, push hay đọc <code class="mono">.env</code>. Thời gian tối đa {cfg?.agent.timeoutMinutes ?? 20} phút.
            </div>
            {run.mrUrl && (
              <button class="link-btn small row-inline" onClick={() => openExternal(run.mrUrl!)}>
                <Icon name="gitlab" size={13} /> Mở MR trên GitLab
              </button>
            )}
          </aside>
          <section class="run-main" aria-labelledby="run-diff">
            {run.diff ? (
              <DiffView diff={run.diff} titleId="run-diff" notesFor={(path) => threads.filter((t) => t.path === path)} />
            ) : (
              <EmptyBox icon={isFinished(run.status) ? "inbox" : "bot"} title={run.status === "coding" || run.status === "preparing" ? "Agent đang sửa…" : "Chưa có thay đổi"}>
                <p class="small muted">{run.status === "coding" || run.status === "preparing" ? "Diff sẽ hiện ở đây khi agent xong." : "Agent không để lại thay đổi nào trong worktree."}</p>
              </EmptyBox>
            )}
          </section>
        </div>
      </div>
      <div class="run-foot" role="region" aria-label="Thao tác với lần chạy">
        {run.status === "preparing" || run.status === "coding" ? (
          <>
            <span class="grow small muted">Agent đang làm việc trong worktree riêng…</span>
            <button class="btn secondary" disabled={busy} onClick={() => act(() => api.reviewPause(run.id))}>
              Tạm dừng
            </button>
            <button class="btn danger" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Hủy
            </button>
          </>
        ) : run.status === "awaiting_approval" ? (
          <>
            <button class="btn ghost danger-fg" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Hủy & xóa worktree
            </button>
            <span class="grow" />
            <button class="btn secondary" disabled={busy} onClick={() => setRedoOpen(true)}>
              Yêu cầu sửa lại…
            </button>
            <button class="btn" disabled={busy || !run.diff} onClick={() => setPushOpen(true)}>
              Duyệt & push…
            </button>
          </>
        ) : run.status === "paused" ? (
          <>
            <span class="grow small muted">Đã tạm dừng. Thay đổi đang làm dở vẫn giữ trong worktree.</span>
            <button class="btn danger" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Hủy
            </button>
            <button class="btn" disabled={busy} onClick={() => act(() => api.reviewResume(run.id))}>
              Tiếp tục
            </button>
          </>
        ) : run.status === "failed" ? (
          <>
            <span class="grow" />
            <button class="btn secondary" disabled={busy} onClick={close}>
              Đóng
            </button>
            <button class="btn" disabled={busy} onClick={() => setRedoOpen(true)}>
              Thử lại…
            </button>
          </>
        ) : run.status === "pushing" ? (
          <span class="grow small muted">Đang kiểm tra lại nhánh trên GitLab và push…</span>
        ) : (
          <>
            <span class="grow small muted">{run.status === "done" ? "Xong. Danh sách comment đã được làm mới." : "Phiên đã hủy, worktree đã xóa."}</span>
            <button class="btn" disabled={busy} onClick={close}>
              Đóng
            </button>
          </>
        )}
      </div>
      {pushOpen && <PushDialog run={run} project={project} onClose={() => setPushOpen(false)} />}
      {redoOpen && <RedoDialog run={run} onClose={() => setRedoOpen(false)} />}
    </>
  );
}

function PushDialog({ run, project, onClose }: { run: ReviewRun; project: string; onClose: () => void }) {
  const [message, setMessage] = useState(() => defaultMessage(run));
  const [reply, setReply] = useState(true);
  const [squash, setSquash] = usePersistentState("review.squash", false);
  const [busy, setBusy] = useState(false);
  const totals = statTotals(run.diffStat);
  const n = run.discussionIds.length;

  const push = async () => {
    setBusy(true);
    try {
      const pushed = await api.reviewApprove(run.id, reply, squash, message.trim() || null);
      if (pushed) toast(`Đã push lên ${run.sourceBranch ?? "nhánh của MR"}`, "ok");
      else toast("Chưa push. Bản sửa vẫn nằm trong worktree.", "info");
      onClose();
    } catch (e) {
      // A refused lease puts the run back to awaiting_approval with the error shown in the log.
      toast(asUiError(e).message, "error", 7000);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`Commit & push lên MR !${run.mrIid}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button class="btn secondary" onClick={onClose}>
            Quay lại diff
          </button>
          <button class="btn" disabled={busy || !message.trim()} onClick={push}>
            {busy ? "Đang push…" : "Commit & push"}
          </button>
        </>
      }
    >
      <div class="stack-12 push-dialog">
        <p class="muted">App đọc lại nhánh trên GitLab ngay trước khi push. Có ai push thêm trong lúc chờ duyệt thì dừng, không ghi đè.</p>
        <dl class="kv compact">
          <dt>Repo</dt>
          <dd class="mono">{project}</dd>
          <dt>Nhánh</dt>
          <dd class="mono">{run.sourceBranch}</dd>
          <dt>Thay đổi</dt>
          <dd>
            {totals.files} file · <span class="ok-fg">+{totals.add}</span> <span class="error-fg">−{totals.del}</span>
          </dd>
        </dl>
        <div class="field">
          <label for="push-msg">Message commit</label>
          <textarea id="push-msg" class="input mono" rows={3} value={message} onInput={(e) => setMessage(e.currentTarget.value)} />
        </div>
        <label class="option-card">
          <input type="checkbox" checked={reply} onChange={() => setReply(!reply)} />
          <span>
            <strong>Trả lời và resolve {n} comment LinearB</strong>
            <span class="small muted block">Trả lời "Đã sửa trong commit &lt;sha&gt;" rồi resolve từng thread. Cần token scope api.</span>
          </span>
        </label>
        <label class="option-card">
          <input type="checkbox" checked={squash} onChange={() => setSquash(!squash)} />
          <span>
            <strong>Gộp nhánh thành 1 commit · force push</strong>
            <span class="small muted block">
              Gộp các commit từ lúc tách khỏi <code class="mono">{run.targetBranch}</code>, giữ message commit đầu, rồi <code class="mono">--force-with-lease</code>. Nhớ cho lần sau.
            </span>
          </span>
        </label>
      </div>
    </Dialog>
  );
}

function RedoDialog({ run, onClose }: { run: ReviewRun; onClose: () => void }) {
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api.reviewRedo(run.id, extra.trim());
      onClose();
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={run.status === "failed" ? "Thử lại" : "Yêu cầu sửa lại"}
      onClose={onClose}
      footer={
        <>
          <button class="btn secondary" onClick={onClose}>
            Hủy
          </button>
          <button class="btn" disabled={busy || (run.status !== "failed" && !extra.trim())} onClick={send}>
            {busy ? "Đang gửi…" : "Chạy lại"}
          </button>
        </>
      }
    >
      <div class="field">
        <label for="redo-extra">Hướng dẫn thêm cho agent</label>
        <textarea id="redo-extra" class="input" rows={4} placeholder="Ví dụ: giữ nguyên tên hàm cũ, chỉ thêm kiểm tra số âm." value={extra} onInput={(e) => setExtra(e.currentTarget.value)} />
        <p class="field-hint">Agent làm tiếp trong cùng worktree, thấy bản sửa hiện tại và hướng dẫn này.</p>
      </div>
    </Dialog>
  );
}
