// Merge requests: my three MR lists (to review, assigned, created) and the selected MR: approve
// state, merge checks, description, the LinearB review, changed files with inline diffs and
// comments, and the other discussions.

import { useEffect, useMemo, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { MergeRequestLists } from "../bindings/MergeRequestLists";
import type { MrDetail } from "../bindings/MrDetail";
import type { MrDiscussion } from "../bindings/MrDiscussion";
import type { MrQuery } from "../bindings/MrQuery";
import type { SourceCheck } from "../bindings/SourceCheck";
import type { UiError } from "../bindings/UiError";
import { Avatar, EmptyBox, ErrorBox, Skeleton, SourceView, openExternal, useFocusRequest, usePersistentState } from "../components/common";
import { FileTree, type InlineComment, type Jump, type TreeFile } from "../components/FileTree";
import { Page, Segmented, Tabs } from "../components/layout";
import { Markdown } from "../components/Markdown";
import { focusItem } from "../components/Palette";
import { Glyph } from "../components/sprite";
import { relativeTime } from "../lib/format";
import { mrLabel } from "../lib/access";
import { approvalText, fileDiff, filePath, hostWords, isOpen, jiraKeyOf, projectOf, stateOf, viewedKey, waitingFor, type MrTab } from "../lib/mr";
import { threadKind } from "../lib/review";
import { scrollToElement } from "../lib/smoothScroll";
import { board, navigate, refresh, settings, toast } from "../store";

const WAIT_PILL = { warn: "amber", ok: "green", "": "grey" } as const;
const KIND_PILL = { err: "red", warn: "amber", "": "grey" } as const;

function reload() {
  refresh(["mr", "linearb"]).catch((e) => toast(asUiError(e).message, "error"));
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
    if (l) for (const t of ["review", "assigned", "created"] as const) if (l[t].some((m) => m.projectId === p && m.iid === i)) setTab(t);
  });
  const waiting = lists ? lists.review.filter((m) => !m.approvedByMe).length : undefined;
  const host = settings.value?.config.gitHost;
  const w = hostWords(host);
  const sub = lists
    ? `${waiting} ${waiting === 1 ? w.mr : w.mrs} waiting for your review, ${lists.assigned.length} assigned to you, ${lists.created.length} created by you`
    : `${w.mrs} to review, assigned to you and created by you`;

  return (
    <Page
      pane
      title={mrLabel(host)}
      sub={sub}
      right={
        <Tabs<MrTab>
          label={`${w.mr} groups`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "review", label: "To review", count: lists?.review.length },
            { id: "assigned", label: "Assigned to me", count: lists?.assigned.length },
            { id: "created", label: "Created by me", count: lists?.created.length },
            { id: "all", label: `All ${w.mrs}` },
          ]}
        />
      }
    >
      <SourceView state={b?.mr} title={mrLabel(host).toLowerCase()} tokenTab="gitlab" onRetry={reload}>
        {(data: MergeRequestLists) => (tab === "all" ? <AllMrs me={data.me} /> : <MrBody lists={data} tab={tab} selected={selected} onSelect={setSelected} />)}
      </SourceView>
    </Page>
  );
}

const idOf = (m: Pick<MergeRequestItem, "projectId" | "iid">) => `${m.projectId}:${m.iid}`;

function MrBody({ lists, tab, selected, onSelect }: { lists: MergeRequestLists; tab: Exclude<MrTab, "all">; selected: string | null; onSelect: (id: string) => void }) {
  const items = lists[tab];
  const current = items.find((m) => idOf(m) === selected) ?? items[0];
  return (
    <div class="split">
      <div class="card enter" style={{ padding: "12px" }} role="list" aria-label="Merge requests">
        {items.length === 0 ? (
          <EmptyBox icon="check" title={tab === "review" ? "Nothing waiting for your review" : "No merge requests here"} />
        ) : (
          items.map((m) => <MrRow key={idOf(m)} mr={m} tab={tab} selected={current === m} onSelect={() => onSelect(idOf(m))} />)
        )}
      </div>
      {current ? (
        <MrDetailPane key={idOf(current)} mr={current} tab={tab} me={lists.me} />
      ) : (
        <div class="card">
          <EmptyBox icon="gitlab" title="Pick a merge request to see it here" />
        </div>
      )}
    </div>
  );
}

type MrState = "merged" | "opened" | "closed" | "all";
type MrWho = "everyone" | "mine" | "reviewed";

/** "All MRs": merged MRs and other people's, by state, by who and by a search, page by page. */
function AllMrs({ me }: { me: string }) {
  const [state, setState] = usePersistentState<MrState>("mr.all.state", "merged");
  const [who, setWho] = usePersistentState<MrWho>("mr.all.who", "everyone");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<MergeRequestItem[] | null>(null);
  const [skipped, setSkipped] = useState<SourceCheck[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | undefined>();
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSearch(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text]);
  const load = (n: number) => {
    const query: MrQuery = { state, who, search, page: n };
    setBusy(true);
    setError(undefined);
    let live = true;
    api.mrSearch(query).then(
      (r) => {
        if (!live) return;
        setItems((old) => {
          const all = n > 1 && old ? [...old, ...r.items] : r.items;
          const seen = new Set<string>();
          return all.filter((m) => !seen.has(idOf(m)) && !!seen.add(idOf(m)));
        });
        setSkipped(r.skipped);
        setMore(r.more);
        setPage(n);
        setBusy(false);
      },
      (e) => {
        if (!live) return;
        setError(asUiError(e));
        setBusy(false);
      },
    );
    return () => {
      live = false;
    };
  };
  useEffect(() => load(1), [state, who, search]);
  const list = items ?? [];
  const current = list.find((m) => idOf(m) === selected) ?? list[0];
  return (
    <div class="split">
      <div class="card enter" style={{ padding: "12px" }}>
        <div class="mr-filters">
          <Segmented<MrState>
            label="MR state"
            value={state}
            onChange={setState}
            options={[
              { id: "merged", label: "Merged" },
              { id: "opened", label: "Open" },
              { id: "closed", label: "Closed" },
              { id: "all", label: "All" },
            ]}
          />
          <Segmented<MrWho>
            label="Whose MRs"
            value={who}
            onChange={setWho}
            options={[
              { id: "everyone", label: "Everyone" },
              { id: "mine", label: "Mine" },
              { id: "reviewed", label: "I review" },
            ]}
          />
          <input class="input" type="search" placeholder="Search title or description, or !123" value={text} onInput={(e) => setText(e.currentTarget.value)} aria-label="Search merge requests" />
        </div>
        {skipped.length > 0 && (
          <p class="mr-skipped" role="status">
            Skipped {skipped.map((c) => c.id).join(", ")}: {skipped[0].error?.message}
          </p>
        )}
        <div role="list" aria-label="Merge requests" aria-busy={busy}>
          {error ? (
            <ErrorBox error={error} onRetry={() => load(1)} tokenTab="gitlab" />
          ) : items === null ? (
            <Skeleton rows={4} label="Looking for merge requests" />
          ) : list.length === 0 ? (
            <EmptyBox icon="gitlab" title={search ? `No merge request matches "${search}"` : "No merge requests here"} />
          ) : (
            list.map((m) => <MrRow key={idOf(m)} mr={m} tab="all" selected={current === m} onSelect={() => setSelected(idOf(m))} />)
          )}
          {more && !error && (
            <button class="btn ghost sm" style={{ width: "100%", marginTop: "8px" }} disabled={busy} onClick={() => load(page + 1)}>
              {busy ? "Loading…" : "Load more"}
            </button>
          )}
        </div>
      </div>
      {current ? (
        <MrDetailPane key={idOf(current)} mr={current} tab="all" me={me} />
      ) : (
        <div class="card">
          <EmptyBox icon="gitlab" title="Pick a merge request to see it here" />
        </div>
      )}
    </div>
  );
}

function MrRow({ mr, tab, selected, onSelect }: { mr: MergeRequestItem; tab: MrTab; selected: boolean; onSelect: () => void }) {
  const wait = waitingFor(mr, tab);
  const who = mr.author?.name ?? projectOf(mr);
  return (
    <div class={`item ${selected ? "sel" : ""}`} role="listitem" aria-current={selected} tabIndex={0} onClick={onSelect} onKeyDown={(e) => e.key === "Enter" && onSelect()}>
      <Avatar name={who} url={mr.author?.avatarUrl} />
      <div class="txt">
        <b>
          <span class="code">{hostWords(mr.source).ref(mr.iid)}</span> {mr.title}
        </b>
        <small>
          {who}, updated {relativeTime(mr.updatedAt)}
        </small>
        <div class="tags">
          {tab === "all" ? (
            <>
              <span class={`pill ${stateOf(mr).pill}`}>{stateOf(mr).text}</span>
              <span class="pill grey">→ {mr.targetBranch}</span>
              {mr.mergedAt && <span class="pill grey">merged {relativeTime(mr.mergedAt)}</span>}
            </>
          ) : (
            <>
              <span class={`pill ${WAIT_PILL[wait.tone]}`}>{wait.text}</span>
              <span class="pill grey">{approvalText(mr)}</span>
              {mr.draft && <span class="pill grey">Draft</span>}
            </>
          )}
          {mr.linearbOpen > 0 && <span class="pill violet">LinearB {mr.linearbOpen}</span>}
          {mr.pipeline?.status === "failed" && <span class="pill red">Pipeline failed</span>}
          {mr.pipeline?.status === "running" && <span class="pill blue">Pipeline running</span>}
        </div>
      </div>
    </div>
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

type Run = (label: string, f: () => Promise<unknown>, ok?: string) => Promise<void>;

const PIPE: Record<string, { text: string; color: string }> = {
  success: { text: "Passed", color: "#027a48" },
  failed: { text: "Failed", color: "#b42318" },
  running: { text: "Running", color: "var(--blue-2)" },
  pending: { text: "Pending", color: "#b54708" },
  manual: { text: "Manual", color: "#5925dc" },
  canceled: { text: "Cancelled", color: "var(--muted)" },
  skipped: { text: "Skipped", color: "var(--muted)" },
};

function sizeOf(lines: number): string {
  return lines < 50 ? "Small" : lines < 300 ? "Medium" : lines < 1000 ? "Large" : "Very large";
}

function MrDetailPane({ mr: listed, tab, me }: { mr: MergeRequestItem; tab: MrTab; me: string }) {
  const { detail, error, load } = useDetail(listed);
  // The list item is the freshest approve state; the detail adds description, files and threads.
  // "All MRs" items come without approvals: the detail has them.
  const fromList = tab !== "all" || !detail;
  const mr: MergeRequestItem = { ...(detail?.mr ?? listed), approvedByMe: fromList ? listed.approvedByMe : detail.mr.approvedByMe, approvals: fromList ? listed.approvals : detail.mr.approvals };
  const open = isOpen(mr);
  const gh = mr.source === "github";
  const w = hostWords(mr.source);
  // Start from what the MR itself is set to on GitLab; the detail is the fresher copy.
  const [squash, setSquash] = useState(listed.squash);
  const [removeBranch, setRemoveBranch] = useState(listed.removeSourceBranch);
  useEffect(() => {
    if (!detail) return;
    setSquash(detail.mr.squash);
    setRemoveBranch(detail.mr.removeSourceBranch);
  }, [detail?.mr.squash, detail?.mr.removeSourceBranch]);
  const [busy, setBusy] = useState(false);
  const [jump, setJump] = useState<Jump | undefined>();
  const jira = jiraKeyOf(mr);
  const author = mr.author?.name;
  const bot = board.value?.linearb.data?.bot;

  const run: Run = async (label, f, ok) => {
    setBusy(true);
    try {
      await f();
      if (ok) toast(ok, "ok");
      load();
    } catch (e) {
      const err = asUiError(e);
      toast(err.message || `${label} failed`, "error");
      if (err.kind === "conflict") load();
    } finally {
      setBusy(false);
    }
  };

  const merge = () =>
    run(
      "Merge",
      async () => {
        await api.mrMerge(mr.projectId, mr.iid, mr.headSha, squash, removeBranch);
        reload();
      },
      `Merged ${w.ref(mr.iid)} into ${mr.targetBranch}`,
    );

  const openIde = () =>
    run("Open in IDE", async () => {
      const dir = await api.mrOpenInIde(mr.projectId, mr.iid);
      toast(`Opened ${dir}`, "ok");
    });

  const ap = mr.approvals;
  const required = ap.required ?? 0;
  const left = ap.left ?? 0;
  const pipe = mr.pipeline ? (PIPE[mr.pipeline.status] ?? { text: mr.pipeline.rawStatus, color: "var(--ink)" }) : undefined;
  const unresolved = detail ? detail.discussions.filter((d) => d.resolvable && !d.resolved) : [];
  const isBot = (d: MrDiscussion) => !!bot && d.notes[0]?.author.username === bot;
  const lbAll = detail ? detail.discussions.filter(isBot) : [];

  const files: TreeFile[] = useMemo(
    () =>
      (detail?.files ?? []).map((f) => ({
        path: filePath(f),
        additions: f.additions,
        deletions: f.deletions,
        isNew: f.newFile,
        deleted: f.deletedFile,
        renamedFrom: f.renamedFile ? f.oldPath : undefined,
        diff: f.tooLarge || f.collapsed || !f.diff ? undefined : fileDiff(f),
        note: f.tooLarge || f.collapsed ? `Too large to show here. Open it on ${w.host}.` : undefined,
      })),
    [detail],
  );
  const comments: InlineComment[] = useMemo(
    () =>
      (detail?.discussions ?? [])
        .filter((d) => d.path && !d.resolved && d.notes.some((n) => !n.system))
        .map((d) => {
          const first = d.notes.find((n) => !n.system)!;
          const kind = isBot(d) ? threadKind(first.body) : undefined;
          return {
            id: d.id,
            path: d.path!,
            line: d.line,
            author: first.author.name,
            bot: isBot(d),
            kind: kind ? { label: kind.label, tone: KIND_PILL[kind.tone] } : undefined,
            body: first.body,
            when: relativeTime(first.createdAt),
            actions: d.resolvable ? (
              <button class="link-btn" disabled={busy} onClick={() => run("Resolve", () => api.mrResolve(mr.projectId, mr.iid, d.id), "Thread resolved")}>
                Resolve
              </button>
            ) : undefined,
          };
        }),
    [detail, bot, busy],
  );

  // The group index knows about conflicts; MRs outside it just skip that check.
  const indexed = board.value?.gitlab.data?.mrIndex.find((x) => x.projectId === mr.projectId && x.iid === mr.iid);
  const checks = [
    // The pipeline informs, it does not block: GitLab still refuses on its own if the project
    // requires a passing pipeline.
    mr.pipeline && { cls: mr.pipeline.status === "success" ? "ok" : "warn", text: `Pipeline ${pipe!.text.toLowerCase()}`, small: mr.pipeline.status === "failed" ? "may block merge" : undefined },
    indexed && { cls: indexed.hasConflicts ? "bad" : "ok", text: indexed.hasConflicts ? `Conflicts with ${mr.targetBranch}` : `No conflicts with ${mr.targetBranch}` },
    mr.draft && { cls: "bad", text: "Marked as draft" },
    required > 0 && { cls: left ? "no" : "ok", text: `Approvals ${ap.approvedBy.length} / ${required}`, small: left ? `${left} more needed` : undefined },
    { cls: unresolved.length ? "warn" : "ok", text: unresolved.length ? `${unresolved.length} unresolved ${unresolved.length === 1 ? "thread" : "threads"}` : "All threads resolved", small: unresolved.length ? "may block merge" : undefined },
  ].filter(Boolean) as { cls: string; text: string; small?: string }[];
  const blocked = checks.filter((c) => c.cls === "bad" || c.cls === "no").length;
  // What stops the merge, most actionable first; GitLab checks again when the button is pressed.
  const mergeHint =
    mr.draft ? `Mark it ready on ${w.host} first`
    : indexed?.hasConflicts ? "Resolve the conflicts first"
    : left ? `Needs ${left} more ${left === 1 ? "approval" : "approvals"}`
    : blocked ? `${blocked} ${blocked === 1 ? "check" : "checks"} still open`
    : mr.pipeline?.status === "failed" ? "Pipeline failed: GitLab may still refuse"
    : `Merges into ${mr.targetBranch}`;

  return (
    <div class="card enter" style={{ padding: "24px" }}>
      <span class="crumbs">
        <button class="crumb repo" onClick={() => openExternal(mr.url.replace(/\/-\/merge_requests\/\d+$/, ""))}>
          <Glyph name="lab" size={14} />
          {projectOf(mr)}
        </button>
        {jira && (
          <button
            class="crumb sub"
            onClick={() => {
              navigate("tasks");
              focusItem("task", jira);
            }}
          >
            <Glyph name="jira" size={14} />
            {jira}
          </button>
        )}
      </span>
      <h2 class="detail-title">
        {w.ref(mr.iid)} {mr.title}
      </h2>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", color: "var(--ink-2)" }}>
        {author && <Avatar name={author} url={mr.author?.avatarUrl} size={24} />}
        {author && <b>{mr.author?.username === me ? "You" : author}</b>}
        {tab === "review" ? "asked you to review" : mr.state === "merged" ? "merged" : mr.state === "closed" ? "closed a request to merge" : "wants to merge"}
        {detail && ` ${commitCount(detail)} from`} <span class="code">{mr.sourceBranch}</span> → <span class="code">{mr.targetBranch}</span>
      </div>
      <div class="mr-actions">
        {!open ? null : mr.author?.username === me ? (
          <button class="btn green sm" disabled title="You opened this merge request; approvals come from reviewers">
            Approve
          </button>
        ) : (
          (mr.approvedByMe ? (
            gh ? (
              <button class="btn approved sm" disabled title="Approved. Dismiss a review on GitHub.">
                Approved
              </button>
            ) : (
            <button class="btn approved sm" disabled={busy} onClick={() => run("Revoke approval", () => api.mrUnapprove(mr.projectId, mr.iid).then(reload), "Approval revoked")}>
              Approved, revoke
            </button>
            )
          ) : (
            <button class="btn green sm" disabled={busy || mr.draft} title={mr.draft ? `This ${w.mr} is a draft` : undefined} onClick={() => run("Approve", () => api.mrApprove(mr.projectId, mr.iid, mr.headSha, null).then(reload), `Approved ${w.ref(mr.iid)}`)}>
              Approve
            </button>
          ))
        )}
        <button class="btn ghost sm" disabled={busy} onClick={openIde}>
          Open in IDE
        </button>
        <button class="btn ghost sm" onClick={() => openExternal(mr.url)}>
          <Glyph name="lab" size={16} />
          {w.host}
        </button>
      </div>

      <div class="tiles four">
        <div class="tile">
          <span>Approvals</span>
          <strong>{required ? `${ap.approvedBy.length} / ${required}` : ap.approvedBy.length}</strong>
          <small>{ap.approvedBy.length ? `${ap.approvedBy.map((u) => (u.username === me ? "you" : u.name)).join(", ")} approved` : "No approvals yet"}</small>
        </div>
        <div class="tile">
          <span>Pipeline</span>
          <strong style={{ color: pipe?.color }}>{pipe?.text ?? "None"}</strong>
          <small>{mr.pipeline?.rawStatus ?? (gh ? "no checks on this PR" : "no pipeline on this MR")}</small>
        </div>
        <div class="tile">
          <span>Changes</span>
          <strong>{mr.changes ? `${mr.changes.files} files` : detail ? `${detail.files.length} files` : "…"}</strong>
          <small>
            {mr.changes && (
              <>
                <span style={{ color: "#027a48" }}>+{mr.changes.additions}</span> <span style={{ color: "#b42318" }}>−{mr.changes.deletions}</span>
              </>
            )}
            {detail && detail.commits.length > 0 && (
              <>
                {mr.changes ? " · " : ""}
                <button class="link-btn" title="Show the commits" onClick={() => {
                    const el = document.getElementById(`commits-${mr.projectId}-${mr.iid}`);
                    if (el) scrollToElement(el);
                  }}>
                  {commitCount(detail)}
                </button>
              </>
            )}
          </small>
        </div>
        <div class="tile">
          <span>Unresolved threads</span>
          <strong style={{ color: mr.unresolvedThreads ? "#c27803" : undefined }}>{mr.unresolvedThreads}</strong>
          <small>{detail ? threadOwners(detail.discussions, bot) : mr.linearbOpen ? `${mr.linearbOpen} LinearB` : ""}</small>
        </div>
      </div>

      {!open ? (
        <div class="mergebox done">
          <div>
            <h3>{stateOf(mr).text}</h3>
            <p class="muted" style={{ margin: 0 }}>
              {mr.state === "merged"
                ? `${mr.mergedBy ? `${mr.mergedBy.username === me ? "You" : mr.mergedBy.name} merged` : "Merged"} into ${mr.targetBranch}${mr.mergedAt ? ` ${relativeTime(mr.mergedAt)}` : ""}${detail ? `, ${commitCount(detail)}` : ""}`
                : `Closed without merging, last updated ${relativeTime(mr.updatedAt)}`}
            </p>
          </div>
        </div>
      ) : (
      <div class="mergebox">
        <div>
          <h3>Merge checks</h3>
          <ul class="todo">
            {checks.map((c, i) => (
              <li key={i} class={c.cls}>
                {c.text} {c.small && <small>{c.small}</small>}
              </li>
            ))}
          </ul>
        </div>
        <div class="mb-act">
          <label>
            <input type="checkbox" checked={squash} onChange={() => setSquash(!squash)} /> {detail && detail.commits.length > 1 ? `Squash ${commitCount(detail)} into 1` : "Squash into 1 commit"}
          </label>
          {!gh && (
            <label>
              <input type="checkbox" checked={removeBranch} onChange={() => setRemoveBranch(!removeBranch)} /> Delete source branch after merge
            </label>
          )}
          <button class="btn sm" disabled={blocked > 0 || busy} onClick={merge}>
            Merge into {mr.targetBranch}
          </button>
          <span class="hint">{mergeHint}</span>
        </div>
      </div>
      )}

      {error ? (
        <div style={{ marginTop: "16px" }}>
          <ErrorBox error={error} onRetry={load} tokenTab="gitlab" />
        </div>
      ) : !detail ? (
        <Skeleton rows={4} label="Loading the merge request" />
      ) : (
        <>
          {detail.description.trim() && (
            <details class="desc" open>
              <summary>
                <svg class="chev-i" width="16" height="16" aria-hidden="true">
                  <use href="#i-chev" />
                </svg>
                Description {author && <small>by {author}</small>}
              </summary>
              <div class="body">
                <Markdown text={detail.description} />
              </div>
            </details>
          )}
          {detail.commits.length > 0 && <Commits mr={mr} detail={detail} />}
          {lbAll.length > 0 && <LinearbReview mr={mr} threads={lbAll} bot={bot!} run={run} busy={busy} onJump={(path, id) => setJump({ path, id, n: (jump?.n ?? 0) + 1 })} />}
          <FileTree
            files={files}
            total={mr.changes?.files}
            comments={comments}
            viewedKey={viewedKey(mr)}
            jump={jump}
            fileActions={() => (
              <button class="btn ghost sm" onClick={openIde}>
                Open in IDE
              </button>
            )}
            footer={
              detail.filesTruncated && (
                <p class="muted" style={{ margin: "8px 4px" }}>
                  Showing the first {detail.files.length} files.{" "}
                  <button class="link-btn" onClick={() => openExternal(`${mr.url}/${gh ? "files" : "diffs"}`)}>
                    See all on {w.host}
                  </button>
                </p>
              )
            }
          />
          <Discussions mr={mr} discussions={detail.discussions.filter((d) => !isBot(d) && d.notes.some((n) => !n.system))} run={run} busy={busy} />
        </>
      )}

    </div>
  );
}

/** "3 commits" ("300+ commits" when GitLab had more than the app reads). */
function commitCount(d: MrDetail): string {
  const n = d.commits.length;
  return `${n}${n >= 300 ? "+" : ""} ${n === 1 ? "commit" : "commits"}`;
}

function Commits({ mr, detail }: { mr: MergeRequestItem; detail: MrDetail }) {
  return (
    <details id={`commits-${mr.projectId}-${mr.iid}`} class="desc commits" open={detail.commits.length <= 5}>
      <summary>
        <svg class="chev-i" width="16" height="16" aria-hidden="true">
          <use href="#i-chev" />
        </svg>
        Commits <small>{commitCount(detail)}</small>
      </summary>
      <ul class="commit-list">
        {detail.commits.map((c) => (
          <li key={c.id}>
            <button class="link-btn code" title="Open on GitLab" onClick={() => openExternal(c.url || `${mr.url}/diffs?commit_id=${c.id}`)}>
              {c.shortId}
            </button>
            <span class="commit-title">{c.title}</span>
            <small class="muted">
              {c.authorName}, {relativeTime(c.authoredAt)}
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}

function threadOwners(ds: MrDiscussion[], bot?: string): string {
  const open = ds.filter((d) => d.resolvable && !d.resolved);
  const by = new Map<string, number>();
  for (const d of open) {
    const a = d.notes[0]?.author;
    const name = a?.username === bot ? "LinearB" : (a?.name ?? "?");
    by.set(name, (by.get(name) ?? 0) + 1);
  }
  return [...by].map(([n, c]) => (n === "LinearB" ? `${c} LinearB` : `${c} from ${n}`)).join(", ") || "None open";
}

function LinearbReview({ mr, threads, bot, run, busy, onJump }: { mr: MergeRequestItem; threads: MrDiscussion[]; bot: string; run: Run; busy: boolean; onJump: (path: string, id: string) => void }) {
  const open = threads.filter((d) => !d.resolved);
  const kinds = new Map<string, { n: number; tone: string }>();
  for (const d of threads) {
    const k = threadKind(d.notes[0]?.body ?? "");
    const label = k?.label ?? "Comment";
    kinds.set(label, { n: (kinds.get(label)?.n ?? 0) + 1, tone: KIND_PILL[k?.tone ?? ""] });
  }
  const latest = [...threads].map((d) => d.notes[0]?.createdAt ?? "").sort().pop();
  const lines = mr.changes ? mr.changes.additions + mr.changes.deletions : undefined;
  return (
    <section class="lbr">
      <div class="lbr-h">
        <span class="lbr-i">
          <Glyph name="bot" size={20} />
        </span>
        <div>
          <h2>LinearB review</h2>
          <small>
            {bot} commented {relativeTime(latest)}
          </small>
        </div>
        <span class="grow" />
        <button
          class="link-btn"
          onClick={() => {
            navigate("review");
            focusItem("review", `${mr.projectId}:${mr.iid}`);
          }}
        >
          Open in Review LinearB
        </button>
      </div>
      <div class="lbr-sum">
        {lines !== undefined && (
          <div>
            <span>PR size</span>
            <b>{sizeOf(lines)}</b>
            <small>
              +{mr.changes!.additions} / −{mr.changes!.deletions}
            </small>
          </div>
        )}
        <div style={{ gridColumn: lines === undefined ? "span 2" : undefined }}>
          <span>Findings</span>
          <b>
            {[...kinds].map(([label, k]) => (
              <i key={label} class={`pill ${k.tone}`}>
                {k.n} {label.toLowerCase()}
              </i>
            ))}
          </b>
        </div>
        <div>
          <span>Resolved</span>
          <b>
            {threads.length - open.length} / {threads.length}
          </b>
        </div>
        <div>
          <span>Files</span>
          <b>{new Set(threads.map((d) => d.path).filter(Boolean)).size}</b>
          <small>with comments</small>
        </div>
      </div>
      {open.map((d) => {
        const first = d.notes[0];
        const k = threadKind(first?.body ?? "");
        const replies = d.notes.length - 1;
        return (
          <div key={d.id} class="lbc-item">
            <div class="meta">
              {k && <span class={`pill ${KIND_PILL[k.tone]}`}>{k.label}</span>}
              {d.path && (
                <span class="code">
                  {d.path}
                  {d.line ? `:${d.line}` : ""}
                </span>
              )}
              <span class="time">{relativeTime(first?.createdAt)}</span>
            </div>
            <Markdown text={first?.body ?? ""} />
            <div class="acts">
              {d.path && (
                <button class="btn ghost sm" onClick={() => onJump(d.path!, d.id)}>
                  Show in diff
                </button>
              )}
              <button class="link-btn" disabled={busy} onClick={() => run("Resolve", () => api.mrResolve(mr.projectId, mr.iid, d.id), "Thread resolved")}>
                Resolve
              </button>
              <span class="grow" />
              <span class="time">{replies ? `${replies} ${replies === 1 ? "reply" : "replies"}` : "No replies yet"}</span>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Discussions({ mr, discussions, run, busy }: { mr: MergeRequestItem; discussions: MrDiscussion[]; run: Run; busy: boolean }) {
  const [comment, setComment] = useState("");
  return (
    <section style={{ marginTop: "24px" }}>
      <div class="files-h">
        <h2>Discussion</h2>
        <span class="time">
          {discussions.length} {discussions.length === 1 ? "thread" : "threads"}
        </span>
      </div>
      {discussions.map((d) => (
        <Thread key={d.id} mr={mr} d={d} run={run} busy={busy} />
      ))}
      <div class="reply-box">
        <textarea class="input" rows={3} placeholder={`Write a comment on this ${hostWords(mr.source).mr}`} aria-label="New comment" value={comment} onInput={(e) => setComment(e.currentTarget.value)} style={{ fontFamily: "var(--font)", fontSize: "14px" }} />
        <div class="acts">
          <button
            class="btn sm"
            disabled={busy || !comment.trim()}
            onClick={() =>
              run(
                "Comment",
                async () => {
                  await api.mrComment(mr.projectId, mr.iid, comment.trim());
                  setComment("");
                },
                "Comment posted",
              )
            }
          >
            Comment
          </button>
        </div>
      </div>
    </section>
  );
}

function Thread({ mr, d, run, busy }: { mr: MergeRequestItem; d: MrDiscussion; run: Run; busy: boolean }) {
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const notes = d.notes.filter((n) => !n.system);
  const first = notes[0];
  return (
    <div class="thread" style={{ opacity: d.resolved ? 0.65 : 1 }}>
      <Avatar name={first.author.name} url={first.author.avatarUrl} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {notes.map((n, i) => (
          <div key={n.id} style={i ? { marginTop: "10px", paddingTop: "10px", borderTop: "1px solid var(--line)" } : undefined}>
            <div class="meta">
              <b style={{ color: "var(--ink)" }}>{n.author.name}</b>
              {i === 0 && d.path && (
                <span class="code">
                  {d.path.split("/").pop()}
                  {d.line ? `:${d.line}` : ""}
                </span>
              )}
              <span>{relativeTime(n.createdAt)}</span>
              {i === 0 && d.resolvable && <span class={`pill ${d.resolved ? "green" : "amber"}`}>{d.resolved ? "Resolved" : "Unresolved"}</span>}
            </div>
            <Markdown text={n.body} />
          </div>
        ))}
        <div style={{ display: "flex", gap: "8px" }}>
          {!replying && (
            <button class="link-btn" onClick={() => setReplying(true)}>
              Reply
            </button>
          )}
          {d.resolvable && !d.resolved && (
            <button class="link-btn" disabled={busy} onClick={() => run("Resolve", () => api.mrResolve(mr.projectId, mr.iid, d.id), "Thread resolved")}>
              Resolve
            </button>
          )}
        </div>
        {replying && (
          <div class="reply-box">
            <textarea class="input" rows={2} placeholder="Reply" aria-label="Reply" value={text} onInput={(e) => setText(e.currentTarget.value)} style={{ fontFamily: "var(--font)", fontSize: "14px" }} />
            <div class="acts">
              <button class="btn ghost sm" onClick={() => setReplying(false)}>
                Cancel
              </button>
              <button
                class="btn sm"
                disabled={busy || !text.trim()}
                onClick={() =>
                  run(
                    "Reply",
                    async () => {
                      await api.mrReply(mr.projectId, mr.iid, d.id, text.trim());
                      setText("");
                      setReplying(false);
                    },
                    "Reply posted",
                  )
                }
              >
                Reply
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

