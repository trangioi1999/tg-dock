// Review LinearB: my MRs with unresolved LinearB comments, picked one by one for the AI to fix in
// its own worktree; then the run view (steps, log, agent summary, the staged diff) and the push
// dialog.

import { useMemo, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { AgentKind } from "../bindings/AgentKind";
import type { LinearbData } from "../bindings/LinearbData";
import type { LinearbMr } from "../bindings/LinearbMr";
import type { ReviewRun } from "../bindings/ReviewRun";
import type { ReviewThread } from "../bindings/ReviewThread";
import { EmptyBox, ErrorBox, SourceView, goSettings, openExternal, useFocusRequest, usePersistentState, useTick } from "../components/common";
import { FileTree, type InlineComment, type TreeFile } from "../components/FileTree";
import { Dialog, Page } from "../components/layout";
import { Markdown } from "../components/Markdown";
import { Glyph } from "../components/sprite";
import { diffPath, parseUnifiedDiff } from "../lib/diff";
import { relativeTime } from "../lib/format";
import { jiraKeyOf, projectOf } from "../lib/mr";
import { STATUS_LABEL, activeRunOf, defaultMessage, groupByProject, hasRepo, isFinished, logSteps, mrKey, sortThreads, statTotals, stepOf, threadKind, type Step } from "../lib/review";
import { board, refresh, reviewRuns, settings, toast } from "../store";

const AGENT_LABEL: Record<AgentKind, string> = { claude: "Claude Code", kiro: "Kiro" };
const KIND_PILL = { err: "red", warn: "amber", "": "grey" } as const;
const RUN_PILL: Record<string, string> = { preparing: "blue", coding: "blue", awaiting_approval: "amber", pushing: "blue", paused: "grey", done: "green", failed: "red", cancelled: "grey" };
const PIPE_PILL: Record<string, [string, string]> = {
  success: ["green", "Pipeline passed"],
  failed: ["red", "Pipeline failed"],
  running: ["blue", "Pipeline running"],
  pending: ["amber", "Pipeline pending"],
  manual: ["violet", "Pipeline manual"],
};

const cleanTitle = (t: string) => t.replace(/^[A-Z][A-Z0-9]+-\d+\s*/, "");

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
  const sub = data ? `${comments} unresolved comments · ${data.items.length} ${data.items.length === 1 ? "MR" : "MRs"} · pick the ones for AI to fix` : "Unresolved LinearB comments on your merge requests";
  return (
    <Page
      pane
      title="Review LinearB"
      sub={sub}
      right={
        data && (
          <span class="pill violet" style={{ height: "32px", padding: "0 14px" }} title="LinearB bot (change it in Settings)">
            <Glyph name="bot" size={16} class="mr6" />
            {data.bot}
          </span>
        )
      }
    >
      <SourceView state={b?.linearb} title="LinearB comments" tokenTab="gitlab" onRetry={reload}>
        {(d: LinearbData) => <ListBody data={d} selected={selected} onSelect={setSelected} onOpenRun={setOpenRun} />}
      </SourceView>
    </Page>
  );
}

// ---------- list ----------

function ListBody({ data, selected, onSelect, onOpenRun }: { data: LinearbData; selected: string | null; onSelect: (id: string) => void; onOpenRun: (id: string) => void }) {
  const repos = settings.value?.config.repos ?? [];
  const groups = groupByProject(data);
  const current = data.items.find((i) => mrKey(i.mr) === selected) ?? data.items[0];
  if (data.items.length === 0)
    return (
      <div class="card">
        <EmptyBox icon="check" title="No unresolved LinearB comments">
          <p>Shows your MRs (author or assignee) with open comments from {data.bot}.</p>
        </EmptyBox>
      </div>
    );
  return (
    <div class="split" style={{ gridTemplateColumns: "340px minmax(0, 1fr)" }}>
      <div class="card enter" style={{ padding: "12px" }}>
        {groups.map((g) => (
          <section key={g.project} aria-label={g.project}>
            <div class="time" style={{ padding: "4px 12px 8px" }}>
              {g.project}
            </div>
            {g.items.map((item) => (
              <MrRow key={mrKey(item.mr)} item={item} repo={hasRepo(repos, g.project)} selected={item === current} onSelect={() => onSelect(mrKey(item.mr))} />
            ))}
          </section>
        ))}
      </div>
      {current && <MrPane key={mrKey(current.mr)} item={current} onOpenRun={onOpenRun} />}
    </div>
  );
}

function MrRow({ item, repo, selected, onSelect }: { item: LinearbMr; repo: boolean; selected: boolean; onSelect: () => void }) {
  const { mr } = item;
  const jira = jiraKeyOf(mr);
  const newest = item.threads.map((t) => t.createdAt).sort().pop();
  const run = activeRunOf(reviewRuns.value, mr.projectId, mr.iid);
  return (
    <div class={`item ${selected ? "sel" : ""}`} role="button" tabIndex={0} aria-current={selected} onClick={onSelect} onKeyDown={(e) => e.key === "Enter" && onSelect()}>
      <div class="txt">
        <b>
          <span class="code">!{mr.iid}</span> {cleanTitle(mr.title)}
        </b>
        <small style={!repo || item.error ? { color: "#b54708" } : undefined}>
          {jira ? `${jira} · ` : ""}
          {!repo ? "no local repo set up" : item.error ? "comments could not be read" : newest ? `commented ${relativeTime(newest)}` : ""}
        </small>
        {run && (
          <div class="tags">
            <span class={`pill ${RUN_PILL[run.status]}`}>AI: {STATUS_LABEL[run.status]}</span>
          </div>
        )}
      </div>
      <span class={`tab ${selected ? "on" : ""}`} style={{ height: "24px", padding: "0 8px" }}>
        <span class="c">{item.threads.length}</span>
      </span>
    </div>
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
  const canRun = !!repo && !run && !busy;
  const pipe = mr.pipeline ? PIPE_PILL[mr.pipeline.status] : undefined;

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
    <div class="enter">
      <div class="card" style={{ padding: "20px 24px", marginBottom: "16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <h2 style={{ margin: 0, fontSize: "20px" }}>
            !{mr.iid} · {cleanTitle(mr.title)}
          </h2>
          <button class="more" onClick={() => openExternal(mr.url)} style={{ color: "var(--blue)", fontSize: "13px" }}>
            Open in GitLab ↗
          </button>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" }}>
          <span class="code">{mr.sourceBranch}</span> → <span class="code">{mr.targetBranch}</span>
          {pipe && <span class={`pill ${pipe[0]}`}>{pipe[1]}</span>}
          {repo ? (
            <span class="time">
              Local repo: <span class="code">{repo.path}</span>
            </span>
          ) : (
            <span class="time" style={{ color: "#b54708" }}>
              No local repo for {project}.{" "}
              <button class="link-btn" onClick={() => goSettings("repos")}>
                Set it up in Settings
              </button>
            </span>
          )}
        </div>
      </div>

      {run && (
        <div class="card agent" style={{ marginBottom: "16px", display: "flex", alignItems: "center", gap: "12px" }} role="status">
          <Glyph name="bot" size={20} />
          <span style={{ flex: 1 }}>
            AI is working on {run.discussionIds.length} {run.discussionIds.length === 1 ? "comment" : "comments"}: <b>{STATUS_LABEL[run.status]}</b>
          </span>
          <button class="btn sm" onClick={() => onOpenRun(run.id)}>
            Open
          </button>
        </div>
      )}
      {item.error && (
        <div style={{ marginBottom: "16px" }}>
          <ErrorBox error={item.error} onRetry={reload} tokenTab="gitlab" />
        </div>
      )}

      {threads.map((t) => (
        <ThreadCard key={t.id} mr={item} thread={t} picked={picked.includes(t.id)} onToggle={() => toggle(t.id)} canRun={canRun} onFix={() => start([t.id])} />
      ))}

      <div class="bar-float" role="region" aria-label="Run AI fix">
        <span class="time">Agent</span>
        <select class="select" aria-label="Agent" value={agent} onChange={(e) => setAgent(e.currentTarget.value as AgentKind)}>
          <option value="claude">{AGENT_LABEL.claude}</option>
          <option value="kiro">{AGENT_LABEL.kiro}</option>
        </select>
        {agent === "claude" && (
          <>
            <span class="time">Model</span>
            <select class="select" aria-label="Model" value={model} onChange={(e) => setModel(e.currentTarget.value)}>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </>
        )}
        <span style={{ flex: 1 }} />
        <b>
          {picked.length} of {threads.length} selected
        </b>
        <button
          class="btn violet sm"
          disabled={!canRun || picked.length === 0}
          title={!repo ? "No local repo set up" : run ? "An AI fix is already running on this MR" : "Fixes in a separate worktree as 1 commit; you review the diff before pushing"}
          onClick={() => start(threads.filter((t) => picked.includes(t.id)).map((t) => t.id))}
        >
          <Glyph name="bot" size={16} />
          {busy ? "Starting…" : `Fix ${picked.length} ${picked.length === 1 ? "comment" : "comments"} with AI`}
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
  const where = thread.path ? `${thread.path}${thread.line ? `:${thread.line}` : ""}` : "General comment";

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
    <div class={`thread ${picked ? "picked" : ""}`}>
      <input type="checkbox" aria-label={`Select comment ${where}`} checked={picked} onChange={onToggle} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="meta">
          {kind && <span class={`pill ${KIND_PILL[kind.tone]}`}>{kind.label}</span>}
          <span class="code" style={{ color: "var(--ink)" }}>
            {where}
          </span>
          · {relativeTime(thread.createdAt)}
          {thread.replies > 0 && ` · ${thread.replies} ${thread.replies === 1 ? "reply" : "replies"}`}
        </div>
        <Markdown text={thread.body} />
        {replying ? (
          <div class="reply-box">
            <textarea class="input" rows={3} placeholder="Reply to this comment" value={text} onInput={(e) => setText(e.currentTarget.value)} style={{ fontFamily: "var(--font)", fontSize: "14px" }} />
            <div class="acts">
              <button class="btn ghost sm" onClick={() => setReplying(false)}>
                Cancel
              </button>
              <button
                class="btn sm"
                disabled={busy || !text.trim()}
                onClick={() =>
                  act(async () => {
                    await api.mrReply(mr.mr.projectId, mr.mr.iid, thread.id, text.trim());
                    setReplying(false);
                    setText("");
                  }, "Reply posted")
                }
              >
                Reply
              </button>
            </div>
          </div>
        ) : (
          <div>
            <button class="link-btn accent" disabled={!canRun} onClick={onFix}>
              Fix this with AI
            </button>
            <button class="link-btn" onClick={() => setReplying(true)}>
              Reply…
            </button>
            <button class="link-btn" disabled={busy} onClick={() => act(() => api.mrResolve(mr.mr.projectId, mr.mr.iid, thread.id), "Comment resolved")}>
              Resolve without fixing
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- run ----------

const STEPS: { id: Step; label: string }[] = [
  { id: "pick", label: "Pick comments" },
  { id: "fix", label: "AI fixed" },
  { id: "push", label: "Review & push" },
];

function RunView({ run, data, onBack }: { run: ReviewRun; data: LinearbData | undefined; onBack: () => void }) {
  useTick();
  const cfg = settings.value?.config;
  const [pushOpen, setPushOpen] = useState(false);
  const [redoOpen, setRedoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const project = run.mrReference?.split("!")[0] ?? "";
  const item = data?.items.find((i) => i.mr.projectId === run.projectId && i.mr.iid === run.mrIid);
  const threads = (item?.threads ?? []).filter((t) => run.discussionIds.includes(t.id));
  const n = run.discussionIds.length;
  const { step, done } = stepOf(run.status);
  const working = run.status === "preparing" || run.status === "coding" || run.status === "pushing";

  const files: TreeFile[] = useMemo(
    () =>
      run.diff
        ? parseUnifiedDiff(run.diff).map((f) => ({
            path: diffPath(f),
            additions: f.additions,
            deletions: f.deletions,
            isNew: f.status === "added",
            deleted: f.status === "deleted",
            renamedFrom: f.status === "renamed" ? f.oldPath : undefined,
            diff: f,
          }))
        : [],
    [run.diff],
  );
  const comments: InlineComment[] = threads
    .filter((t) => t.path)
    .map((t) => {
      const k = threadKind(t.body);
      return { id: t.id, path: t.path!, line: t.line, author: data?.bot ?? "LinearB", bot: true, kind: k ? { label: k.label, tone: KIND_PILL[k.tone] } : undefined, body: t.body, when: relativeTime(t.createdAt) };
    });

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
    <div class="scroll screen">
      <div class="page-h">
        <button class="iconbtn" aria-label="Back to Review LinearB" title="Back" onClick={onBack} style={{ alignSelf: "center" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <div>
          <h1>
            AI fixes {n} LinearB {n === 1 ? "comment" : "comments"}
          </h1>
          <p>
            Review LinearB › !{run.mrIid} · {project}
            {run.sourceBranch ? ` · ${run.sourceBranch}` : ""}
          </p>
        </div>
        <div class="grow" />
        <div class="right">
          <div class="tabs" aria-label="Steps">
            {STEPS.map((s, i) => (
              <span key={s.id} class={`tab ${s.id === step ? "on" : ""}`} aria-current={s.id === step ? "step" : undefined}>
                <span class="c">{done.includes(s.id) ? "✓" : i + 1}</span>
                {s.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div class="split" style={{ gridTemplateColumns: "340px minmax(0, 1fr)" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div class="card agent enter">
            <div class="card-h">
              <Glyph name="bot" size={20} />
              <h2>{AGENT_LABEL[run.agent]}</h2>
              <span class={`pill ${RUN_PILL[run.status]}`} style={{ marginLeft: "auto" }}>
                {STATUS_LABEL[run.status]}
              </span>
            </div>
            <div class="steps">
              {["preparing", "coding", "awaiting_approval", "pushing"].map((s, i, all) => {
                const at = all.indexOf(run.status === "paused" ? "coding" : run.status === "done" ? "end" : run.status);
                const cur = run.status === "done" ? 4 : at;
                return <i key={s} class={i < cur ? "done" : i === cur && working ? "now" : i === cur ? "done" : ""} />;
              })}
            </div>
            <div class="log">
              {logSteps(run).map((s, i) => (
                <div key={i} style={s.state === "error" ? { color: "#b42318" } : undefined}>
                  <span style={s.state === "active" ? { color: "var(--blue)" } : s.state === "error" ? { color: "#b42318" } : undefined}>{s.state === "active" ? "›" : s.state === "error" ? "✕" : "✓"}</span> {s.message}
                </div>
              ))}
              {run.log.length === 0 && <div>Waiting to start…</div>}
            </div>
            <p class="time" style={{ margin: "10px 0 0" }}>
              {run.model ? `${run.model} · ` : ""}started {relativeTime(run.createdAt)}
            </p>
          </div>
          {run.error && (
            <div class="state-box err" role="alert">
              <h3>The run stopped</h3>
              <p style={{ color: "inherit" }}>{run.error}</p>
            </div>
          )}
          {run.summary && (
            <div class="card enter">
              <div class="card-h">
                <h2>Agent summary</h2>
              </div>
              <Markdown text={run.summary} />
            </div>
          )}
          {run.commitSha && (
            <div class="card enter">
              <ul class="todo">
                <li class="ok">
                  Pushed <span class="code">{run.commitSha.slice(0, 8)}</span> to <span class="code">{run.sourceBranch}</span>
                </li>
                {run.resolvedIds.length > 0 && <li class="ok">Resolved {run.resolvedIds.length} comments</li>}
              </ul>
            </div>
          )}
          <p class="time" style={{ margin: "0 4px" }}>
            The agent may not commit, push or read <span class="code">.env</span>. Time limit {cfg?.agent.timeoutMinutes ?? 20} min.
            {run.mrUrl && (
              <>
                {" "}
                <button class="link-btn" onClick={() => openExternal(run.mrUrl!)}>
                  Open MR on GitLab
                </button>
              </>
            )}
          </p>
        </div>

        <div class="card enter" style={{ padding: "8px 24px 24px" }}>
          {run.diff ? (
            <FileTree files={files} comments={comments} title="Agent's changes" viewedKey={`tg-dock.viewed.run.${run.id}`} />
          ) : (
            <EmptyBox icon={isFinished(run.status) ? "inbox" : "bot"} title={working ? "The agent is fixing…" : "No changes"}>
              <p>{working ? "The diff shows here when the agent is done." : "The agent left no changes in the worktree."}</p>
            </EmptyBox>
          )}
        </div>
      </div>

      <div class="bar-float" role="region" aria-label="Run actions">
        {run.status === "preparing" || run.status === "coding" ? (
          <>
            <span class="time" style={{ flex: 1 }}>
              The agent works in its own worktree…
            </span>
            <button class="btn ghost sm" disabled={busy} onClick={() => act(() => api.reviewPause(run.id))}>
              Pause
            </button>
            <button class="btn danger sm" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Cancel
            </button>
          </>
        ) : run.status === "awaiting_approval" ? (
          <>
            <button class="btn danger sm" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Discard and delete worktree
            </button>
            <span style={{ flex: 1 }} />
            <button class="btn ghost sm" disabled={busy} onClick={() => setRedoOpen(true)}>
              Ask for changes…
            </button>
            <button class="btn violet sm" disabled={busy || !run.diff} onClick={() => setPushOpen(true)}>
              Review & push…
            </button>
          </>
        ) : run.status === "paused" ? (
          <>
            <span class="time" style={{ flex: 1 }}>
              Paused. Work in progress stays in the worktree.
            </span>
            <button class="btn danger sm" disabled={busy} onClick={() => act(() => api.reviewCancel(run.id))}>
              Cancel
            </button>
            <button class="btn sm" disabled={busy} onClick={() => act(() => api.reviewResume(run.id))}>
              Resume
            </button>
          </>
        ) : run.status === "failed" ? (
          <>
            <span style={{ flex: 1 }} />
            <button class="btn ghost sm" disabled={busy} onClick={close}>
              Close
            </button>
            <button class="btn sm" disabled={busy} onClick={() => setRedoOpen(true)}>
              Try again…
            </button>
          </>
        ) : run.status === "pushing" ? (
          <span class="time">Checking the branch on GitLab again and pushing…</span>
        ) : (
          <>
            <span class="time" style={{ flex: 1 }}>
              {run.status === "done" ? "Done. The comment list was refreshed." : "Cancelled, the worktree was deleted."}
            </span>
            <button class="btn sm" disabled={busy} onClick={close}>
              Close
            </button>
          </>
        )}
      </div>
      {pushOpen && <PushDialog run={run} project={project} onClose={() => setPushOpen(false)} />}
      {redoOpen && <RedoDialog run={run} onClose={() => setRedoOpen(false)} />}
    </div>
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
      if (pushed) toast(`Pushed to ${run.sourceBranch ?? "the MR branch"}`, "ok");
      else toast("Not pushed. The fix is still in the worktree.", "info");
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
      title={`Commit & push to MR !${run.mrIid}?`}
      onClose={onClose}
      footer={
        <>
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Back to the diff
          </button>
          <button class="btn violet sm" disabled={busy || !message.trim()} onClick={push}>
            {busy ? "Pushing…" : "Commit & push"}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, color: "var(--ink-2)" }}>TG Dock reads the branch on GitLab again right before pushing. If someone pushed meanwhile, it stops instead of overwriting.</p>
      <dl class="kv" style={{ gridTemplateColumns: "100px minmax(0, 1fr)", gap: "8px 16px" }}>
        <dt>Repo</dt>
        <dd class="code">{project}</dd>
        <dt>Branch</dt>
        <dd class="code">{run.sourceBranch}</dd>
        <dt>Changes</dt>
        <dd>
          {totals.files} files · <span style={{ color: "#027a48" }}>+{totals.add}</span> <span style={{ color: "#b42318" }}>−{totals.del}</span>
        </dd>
      </dl>
      <div class="field">
        <label for="push-msg">Commit message</label>
        <textarea id="push-msg" class="input" rows={3} value={message} onInput={(e) => setMessage(e.currentTarget.value)} />
      </div>
      <label class="ob-opt" style={{ display: "flex", gap: "10px", alignItems: "flex-start", cursor: "pointer" }}>
        <input type="checkbox" checked={reply} onChange={() => setReply(!reply)} style={{ marginTop: "3px" }} />
        <span>
          <b>
            Reply to and resolve {n} LinearB {n === 1 ? "comment" : "comments"}
          </b>
          <small style={{ display: "block", color: "var(--muted)" }}>Replies "Fixed in commit &lt;sha&gt;" and resolves each thread. Needs a token with the api scope.</small>
        </span>
      </label>
      <label class="ob-opt" style={{ display: "flex", gap: "10px", alignItems: "flex-start", cursor: "pointer" }}>
        <input type="checkbox" checked={squash} onChange={() => setSquash(!squash)} style={{ marginTop: "3px" }} />
        <span>
          <b>Squash the branch into 1 commit and force push</b>
          <small style={{ display: "block", color: "var(--muted)" }}>
            Squashes the commits since <span class="code">{run.targetBranch}</span>, keeps the first message, then pushes with <span class="code">--force-with-lease</span>. Remembered for next time.
          </small>
        </span>
      </label>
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
      title={run.status === "failed" ? "Try again" : "Ask for changes"}
      onClose={onClose}
      footer={
        <>
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={busy || (run.status !== "failed" && !extra.trim())} onClick={send}>
            {busy ? "Sending…" : "Run again"}
          </button>
        </>
      }
    >
      <div class="field">
        <label for="redo-extra">More instructions for the agent</label>
        <textarea id="redo-extra" class="input" rows={4} placeholder="e.g. Keep the old function name, only add the negative check." value={extra} onInput={(e) => setExtra(e.currentTarget.value)} style={{ fontFamily: "var(--font)", fontSize: "14px" }} />
        <small>The agent continues in the same worktree, with the current fix and these instructions.</small>
      </div>
    </Dialog>
  );
}
