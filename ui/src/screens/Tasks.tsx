// Tasks: my Jira tasks as Epic → US → sub-task (or a flat list) on the left, the selected task on
// the right: breadcrumbs, time logged, my logs, today's FTE and the merge flow built from GitLab.

import { useEffect, useMemo, useState } from "preact/hooks";
import type { DateInput } from "../bindings/DateInput";
import type { GitLabData } from "../bindings/GitLabData";
import type { IssueDates } from "../bindings/IssueDates";
import type { JiraTransition } from "../bindings/JiraTransition";
import type { JiraData } from "../bindings/JiraData";
import type { SourceId } from "../bindings/SourceId";
import type { SprintReport } from "../bindings/SprintReport";
import type { TaskItem } from "../bindings/TaskItem";
import { Fragment } from "preact";
import { api, asUiError } from "../api";
import { EmptyBox, SourceView, copyText, goSettings, openExternal, useFocusRequest, usePersistentState } from "../components/common";
import { Dialog, Page, Segmented, Tabs } from "../components/layout";
import { focusItem } from "../components/Palette";
import { Glyph } from "../components/sprite";
import { dueInfo, dueLabel, todayKey } from "../lib/due";
import { clockTime, formatFte, formatHours, relativeTime, shortDate, weekdayShort } from "../lib/format";
import { pushesForKeyOn, type GitTone } from "../lib/gitLinks";
import { rowGitChip, subtasksGit, taskGitView, type TaskGitView } from "../lib/taskGit";
import { childrenOf, statusHint, transitionFor, type StatusHint } from "../lib/taskStatus";
import { asksForTimeSpent, between, breaksAcross, endTime, formatDuration, jiraStarted, nextStart, parseDuration, restOfDay, workStart, worklogNotOnScreen } from "../lib/worklog";
import { ancestorsOf, buildRows, myLogs, progressOf, tabCounts, timeOf, typeLabel, type Row, type TaskTab, type TaskView } from "../lib/taskTree";
import { readyForTest } from "../lib/readyForTest";
import { addWorkDays, datesToSend, endOfWeek, initialDates, rangeError, startsWork } from "../lib/startDates";
import { only, sourceAllowed } from "../lib/access";
import { board, navigate, refresh, settings, setup, toast } from "../store";

const SOURCES: SourceId[] = ["jira", "gitlab", "sprint"];
const TONE_PILL: Record<GitTone, string> = { ok: "green", run: "blue", warn: "amber", err: "red", none: "grey" };
const CAT_PILL = { todo: "grey", inprogress: "blue", done: "green", unknown: "grey" } as const;

function reload(sources: SourceId[] = SOURCES) {
  refresh(sources.filter((x) => sourceAllowed(x, setup.value))).catch((e) => toast(asUiError(e).message, "error"));
}

const Chev = ({ size = 14, class: cls }: { size?: number; class?: string }) => (
  <svg class={cls} width={size} height={size} aria-hidden="true">
    <use href="#i-chev" />
  </svg>
);

/** The task tree's tabs plus "Ready for test", a flat list of the sprint's issues. */
type Tab = TaskTab | "ready";

/** A tab to open Tasks on, set by `openReadyForTest` (Home's count). */
let nextTab: Tab | null = null;
export function openReadyForTest(): void {
  nextTab = "ready";
  navigate("tasks");
}

export function Tasks() {
  const b = board.value;
  // Opening Tasks starts on "My tasks", unless Home asked for "Ready for test".
  const [tab, setTab] = useState<Tab>(() => {
    const t = nextTab ?? "mine";
    nextTab = null;
    return t;
  });
  const [selected, setSelected] = usePersistentState<string | null>("tasks.selected", null);
  useFocusRequest("task", (key) => {
    setSelected(key);
    // Stay on "My tasks" when the task is there; otherwise show the whole sprint.
    if (!board.value?.jira.data?.mine.includes(key)) setTab("sprint");
  });
  const jira = b?.jira.data;
  const today = todayKey();
  const counts = jira ? tabCounts(jira, today) : undefined;
  const report = b?.sprint.data ?? null;
  const statuses = settings.value?.config.jira.readyForTestStatuses ?? [];
  const ready = report ? readyForTest(report.issues, statuses) : undefined;
  // Jira only (BA/BU): no branches, MRs, FTE or IDE.
  const hasGit = only(setup.value) !== "jira";

  const sub = [
    report ? `${report.sprint.name}, ${report.totals.remainingWorkDays} working days left` : undefined,
    jira ? `${jira.mine.length} tasks assigned to you` : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Page
      pane
      title="Tasks"
      sub={sub || (hasGit ? "Jira tasks with their branches and MRs" : "Jira tasks")}
      right={
        <Tabs<Tab>
          label="Task groups"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "mine", label: "My tasks", count: counts?.mine },
            { id: "due", label: "Due", count: counts?.due },
            { id: "sprint", label: "Whole sprint", count: counts?.sprint },
            { id: "ready", label: "Ready for test", count: ready?.length },
          ]}
        />
      }
    >
      {tab === "ready" ? (
        <SourceView state={b?.sprint} title="Sprint" tokenTab="jira" onRetry={() => reload(["sprint"])}>
          {(data: SprintReport | null) => <ReadyList report={data} statuses={statuses} />}
        </SourceView>
      ) : (
        <SourceView state={b?.jira} title="Jira tasks" tokenTab="jira" onRetry={() => reload(["jira"])}>
          {(data: JiraData) => <TasksBody data={data} tab={tab} selected={selected} onSelect={setSelected} report={report} hasGit={hasGit} gitlab={hasGit ? b?.gitlab.data : undefined} gitlabStatus={hasGit ? b?.gitlab.status : undefined} />}
        </SourceView>
      )}
    </Page>
  );
}

function TasksBody(props: {
  data: JiraData;
  tab: TaskTab;
  selected: string | null;
  onSelect: (key: string | null) => void;
  report: SprintReport | null;
  hasGit: boolean;
  gitlab?: GitLabData;
  gitlabStatus?: string;
}) {
  const { data, gitlab } = props;
  const [query, setQuery] = usePersistentState("tasks.query", "");
  const [collapsed, setCollapsed] = usePersistentState<Record<string, boolean>>("tasks.collapsed", {});
  const [view, setView] = usePersistentState<TaskView>("tasks.view", "tree");
  const today = todayKey();
  const rows = useMemo(() => buildRows(data, { tab: props.tab, view, query, collapsed, today }), [data, props.tab, view, query, collapsed, today]);
  const gitViews = useMemo(() => {
    const out = new Map<string, TaskGitView>();
    if (!gitlab) return out;
    for (const row of rows) if (row.task && row.task.level !== "epic") out.set(row.task.key, taskGitView(row.task, data, gitlab));
    return out;
  }, [rows, gitlab, data]);

  const selectedTask = (props.selected && data.issues[props.selected]) || data.issues[rows.find((r) => r.task && data.mine.includes(r.task.key))?.id ?? ""];
  const epics = data.tree.filter((n) => data.issues[n.key]?.level === "epic").length;
  const stories = Object.values(data.issues).filter((t) => t && t.level === "standard").length;
  const toggle = (row: Row) => setCollapsed({ ...collapsed, [row.id]: row.expanded });
  const parents = rows.filter((r) => r.hasChildren || r.group);
  const setAll = (open: boolean) => setCollapsed(Object.fromEntries(parents.map((r) => [r.id, !open])));

  return (
    <div class="split">
      <div class="card tree enter" style={{ padding: "12px" }}>
        <label class="search" style={{ width: "100%", marginBottom: "8px" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input placeholder="Search by key or title" aria-label="Search tasks" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        </label>
        <div class="tree-tools">
          <span class="time">
            {epics} epics, {stories} stories
          </span>
          <span class="grow" />
          {view === "tree" && (
            <>
              <button class="link-btn" onClick={() => setAll(true)} title="Expand all">
                Expand
              </button>
              <button class="link-btn" onClick={() => setAll(false)} title="Collapse all">
                Collapse
              </button>
            </>
          )}
          <Segmented<TaskView>
            label="Show tasks as"
            value={view}
            onChange={setView}
            options={[
              { id: "tree", label: "Tree" },
              { id: "list", label: "List" },
            ]}
          />
        </div>
        <div role="tree" aria-label="Jira tasks">
          {data.mine.length === 0 ? (
            <EmptyBox title="No tasks match your JQL">
              <p>You are done, or the JQL filters too much.</p>
            </EmptyBox>
          ) : rows.length === 0 ? (
            <EmptyBox icon="search" title="No tasks match this filter">
              {query && (
                <button class="btn ghost sm" onClick={() => setQuery("")}>
                  Clear search
                </button>
              )}
            </EmptyBox>
          ) : (
            rows.map((row) =>
              row.group ? (
                <div key={row.id} class={`node ${row.expanded ? "" : "closed"}`}>
                  <div class="item" role="treeitem" aria-expanded={row.expanded} onClick={() => toggle(row)}>
                    <button class="chev" aria-label={`${row.expanded ? "Collapse" : "Expand"} ${row.group.label}`} aria-expanded={row.expanded}>
                      <Chev />
                    </button>
                    <div class="txt">
                      <b>{row.group.label}</b>
                    </div>
                    <span class="count">{row.group.count}</span>
                  </div>
                </div>
              ) : (
                <TaskRow key={row.id} row={row} data={data} git={gitViews.get(row.id)} selected={selectedTask?.key === row.id} onSelect={() => props.onSelect(row.id)} onToggle={() => toggle(row)} />
              ),
            )
          )}
        </div>
      </div>
      {selectedTask ? (
        <TaskDetail key={selectedTask.key} task={selectedTask} data={data} hasGit={props.hasGit} gitlab={gitlab} gitlabStatus={props.gitlabStatus} report={props.report} onSelect={props.onSelect} />
      ) : (
        <div class="card">
          <EmptyBox icon="list" title="Pick a task to see it here" />
        </div>
      )}
    </div>
  );
}

function TaskRow(props: { row: Row; data: JiraData; git?: TaskGitView; selected: boolean; onSelect: () => void; onToggle: () => void }) {
  const { row, data } = props;
  const task = row.task!;
  const leaf = !row.hasChildren && task.level !== "epic" && !(task.level === "standard" && row.node?.children.length);
  const mine = data.mine.includes(task.key);
  const due = dueInfo(task, todayKey());
  const { spent, estimate } = timeOf(task);
  const progress = !leaf && row.node ? progressOf(row.node, data.issues) : undefined;
  const chip = props.git ? rowGitChip(props.git) : undefined;
  const linearb = props.git?.linearb;
  // As the prototype's nested .kids: 23px margin + 8px padding per level, the dashed line on the margin edge.
  const indent = row.depth ? 23 + (Math.min(row.depth, 3) - 1) * 31 : 0;
  const kids = row.node?.children.length ?? 0;

  return (
    <div class={`node ${row.hasChildren && !row.expanded ? "closed" : ""}`} style={{ position: "relative", marginLeft: `${indent}px`, borderLeft: row.depth ? "1px dashed var(--line-strong)" : undefined, paddingLeft: row.depth ? "8px" : undefined }}>
      {Array.from({ length: Math.max(0, Math.min(row.depth, 3) - 1) }, (_, i) => (
        <i key={i} class="tree-guide" style={{ left: `${-1 - 31 * (i + 1)}px` }} />
      ))}
      <div
        class={`item ${props.selected ? "sel" : ""} ${DUE_CLASS[due?.state ?? ""] ?? ""}`}
        style={{ opacity: !mine && leaf ? 0.6 : 1 }}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-selected={props.selected}
        aria-expanded={row.hasChildren ? row.expanded : undefined}
        onClick={props.onSelect}
      >
        {row.hasChildren ? (
          <button
            class="chev"
            aria-label={`${row.expanded ? "Collapse" : "Expand"} ${task.key}`}
            aria-expanded={row.expanded}
            onClick={(e) => {
              e.stopPropagation();
              props.onToggle();
            }}
          >
            <Chev />
          </button>
        ) : (
          <span
            class="sdot"
            title={task.status}
            style={
              task.statusCategory === "done" ? { background: "#12b76a" } : task.statusCategory === "inprogress" ? { background: "var(--blue)" } : { border: "2px solid #98a2b3", boxSizing: "border-box" }
            }
          />
        )}
        {!leaf && <span class={`lvl ${task.level === "epic" ? "epic" : "us"}`}>{task.level === "epic" ? "EPIC" : typeLabel(task) === "Story" ? "US" : typeLabel(task).toUpperCase()}</span>}
        <div class="txt">
          <b>{task.title}</b>
          <small>
            <span class="code">{task.key}</span>
            {progress && progress.total > 0 && task.level === "epic" ? ` · ${progress.done}/${progress.total} done` : !leaf && kids ? ` · ${kids} ${kids === 1 ? "subtask" : "subtasks"}` : ""}
            {row.path ? ` · ${row.path}` : ""}
          </small>
          {leaf && (
            <div class="tags">
              <span class={`pill ${CAT_PILL[task.statusCategory]}`}>{task.status}</span>
              {due && <span class={`pill ${due.state === "overdue" ? "red" : due.state === "today" ? "amber" : "grey"}`}>{dueLabel(due, task.dueDate!)}</span>}
              {linearb && <span class="pill violet">LinearB {linearb.count}</span>}
              {chip && !linearb && <span class={`pill ${TONE_PILL[chip.tone]}`}>{chip.text}</span>}
              {!mine && task.assignee && <Assignee name={task.assignee} />}
            </div>
          )}
        </div>
        <span class="hrs" title="Logged / estimate (everyone)">
          {spent || estimate ? `${formatHours(spent)} / ${formatHours(estimate)}` : "—"}
        </span>
      </div>
    </div>
  );
}

/** Border tone of a tree row by due date: today dashed amber, overdue dashed red. */
const DUE_CLASS: Record<string, string> = { today: "due-today", overdue: "due-over", tomorrow: "due-soon" };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  // Vietnamese names put the given name last: "Trần Văn Giỏi" → "G".
  return (parts.length > 1 ? parts[parts.length - 1][0] : parts[0][0]).toUpperCase();
}

/** Who a task is assigned to: avatar initial + full name, "(you)" when mine. */
function Assignee(props: { name?: string | null; me?: boolean }) {
  if (!props.name) return <span class="assignee none" title="Assignee">Not assigned</span>;
  return (
    <span class={`assignee ${props.me ? "me" : ""}`} title={`Assignee: ${props.name}`}>
      <i>{initials(props.name)}</i>
      {props.name}
      {props.me && <small>(you)</small>}
    </span>
  );
}

// ---------- ready for test ----------

/** Issues of the active sprint (anyone's) in a "Ready for test" status; a row opens Jira. */
function ReadyList({ report, statuses }: { report: SprintReport | null; statuses: string[] }) {
  if (!statuses.length) {
    return (
      <EmptyBox icon="check" title="Choose which statuses mean ready for test">
        <span class="time">Tasks of the active sprint in those statuses show here, whoever they are assigned to.</span>
        <button class="btn ghost sm" onClick={() => goSettings("jira")}>
          Open Settings
        </button>
      </EmptyBox>
    );
  }
  if (!report) {
    return (
      <EmptyBox icon="calendar" title="No active sprint">
        <span class="time">Pick a Scrum board with a running sprint in Settings › Sprint.</span>
        <button class="btn ghost sm" onClick={() => goSettings("sprint")}>
          Open Settings
        </button>
      </EmptyBox>
    );
  }
  const list = readyForTest(report.issues, statuses);
  if (!list.length) {
    return (
      <EmptyBox icon="check" title="Nothing is ready for test in this sprint">
        <span class="time">Looking for: {statuses.join(", ")}</span>
      </EmptyBox>
    );
  }
  return (
    <div class="card enter ready-list" style={{ padding: "12px" }}>
      {list.map((i) => (
        <button key={i.key} class="row" onClick={() => openExternal(i.url)} title={`Open ${i.key} in Jira`}>
          <span class="logo" style={{ background: "var(--blue-soft)" }}>
            <Glyph name="jira" size={20} />
          </span>
          <div class="txt">
            <b>{i.summary}</b>
            <small>
              <span class="code">{i.key}</span> · {i.subtask ? "Sub-task" : i.issueType || "Issue"}
            </small>
          </div>
          <span class={`pill ${CAT_PILL[i.statusCategory]}`}>{i.status}</span>
          <Assignee name={i.assignee} me={i.mine} />
        </button>
      ))}
    </div>
  );
}

// ---------- detail ----------

function TaskDetail(props: { task: TaskItem; data: JiraData; hasGit: boolean; gitlab?: GitLabData; gitlabStatus?: string; report: SprintReport | null; onSelect: (k: string) => void }) {
  const { task, data, gitlab, report } = props;
  const ancestors = ancestorsOf(task, data);
  const due = dueInfo(task, todayKey());
  const mine = data.mine.includes(task.key);
  const { spent, estimate } = timeOf(task);
  const git = gitlab ? taskGitView(task, data, gitlab) : undefined;
  const ideMr = git?.mrs.find((m) => m.mr.state === "opened")?.mr ?? git?.mrs[0]?.mr;
  const crumbClass = (t: TaskItem) => (t.level === "epic" ? "epic" : t.level === "subtask" ? "sub" : "us");
  const crumbTag = (t: TaskItem) => (t.level === "epic" ? "EPIC" : t.level === "subtask" ? "" : "US");
  // The log dialog; opened by a status change Jira refused for want of the time spent, it
  // comes with that move picked.
  const [logging, setLogging] = useState<{ move?: string } | null>(null);
  const needsTime = (t: JiraTransition) => setLogging({ move: t.id });
  // To Do → In Progress asks for the start and end dates first.
  const [starting, setStarting] = useState<JiraTransition | null>(null);

  return (
    <div class="card enter" style={{ padding: "24px" }} aria-live="polite">
      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        <span class="crumbs">
          {[...ancestors, task].map((a, i) => (
            <Fragment key={a.key}>
              {i > 0 && <span class="sep">›</span>}
              <button class={`crumb ${crumbClass(a)}`} onClick={() => (a.key === task.key ? copyText(a.key) : props.onSelect(a.key))} title={a.key === task.key ? `Copy ${a.key}` : a.title}>
                {crumbTag(a) && <i>{crumbTag(a)}</i>}
                {a.key}
              </button>
            </Fragment>
          ))}
        </span>
        <div style={{ flex: 1 }} />
        <button class="btn ghost sm" onClick={() => openExternal(task.url)}>
          Open in Jira
        </button>
        <button class="btn sm" onClick={() => setLogging({})}>
          Log work
        </button>
        {ideMr && (
          <button class="btn sm" onClick={() => api.mrOpenInIde(ideMr.projectId, ideMr.iid).catch((e) => toast(asUiError(e).message, "error"))}>
            Open in IDE
          </button>
        )}
      </div>
      <h2 class="detail-title">{task.title}</h2>
      <div class="tags" style={{ margin: 0 }}>
        <StatusMenu task={task} onNeedsTime={needsTime} onStart={setStarting} />
        {due && (
          <span class={`pill ${due.state === "overdue" ? "red" : due.state === "today" ? "amber" : "grey"}`}>
            Due {shortDate(task.dueDate!)}
            {due.state === "overdue" ? ", overdue" : ""}
          </span>
        )}
        <Assignee name={task.assignee} me={mine} />
      </div>
      <StatusHintBox task={task} hint={statusHint(task, childrenOf(task, data))} onNeedsTime={needsTime} onStart={setStarting} />
      <div class="tiles">
        <div class="tile">
          <span>Logged / estimate</span>
          <strong>
            {formatHours(spent)} / {estimate ? formatHours(estimate) : "—"}
          </strong>
          {estimate > 0 && (
            <div class="meter">
              <i style={{ width: `${Math.min(100, (spent / estimate) * 100)}%`, background: spent > estimate ? "var(--red)" : undefined }} />
            </div>
          )}
        </div>
        <MyLogs report={report} taskKey={task.key} />
        {props.hasGit && <FteToday report={report} gitlab={gitlab} taskKey={task.key} />}
      </div>

      {starting && <StartWorkDialog key={starting.id} task={task} move={starting} sprintEnd={report?.sprint.endDate} onClose={() => setStarting(null)} onNeedsTime={(t) => (setStarting(null), needsTime(t))} />}
      {logging && <LogWorkDialog key={logging.move ?? ""} task={task} report={report} initialMove={logging.move} needsTime={!!logging.move} onClose={() => setLogging(null)} />}
      {!props.hasGit ? null : gitlab && git ? (
        <MergeFlow task={task} git={git} gitlab={gitlab} jira={data} onSelect={props.onSelect} />
      ) : (
        <p class="muted">{props.gitlabStatus === "unconfigured" ? (settings.value?.config.gitHost === "github" ? "Branches, MRs and the merge flow of a task are read from GitLab, not GitHub yet." : "Connect GitLab to see the branch, MR and merge flow for this task.") : "Waiting for GitLab…"}</p>
      )}
    </div>
  );
}

const QUICK_DURATIONS = ["30m", "1h", "2h", "4h"];

/**
 * Log time on an issue: date, from–to or how long, an optional comment. "From" starts where the
 * day's last worklog ended; changing "To" sets the duration and the other way round.
 */
function LogWorkDialog({ task, report, onClose, initialMove = "", needsTime = false }: { task: TaskItem; report: SprintReport | null; onClose: () => void; initialMove?: string; needsTime?: boolean }) {
  const [date, setDate] = useState(todayKey());
  const day = report?.days.find((d) => d.date === date);
  const [start, setStart] = useState(() => nextStart(day?.entries ?? []));
  const [time, setTime] = useState("");
  const [endEdit, setEndEdit] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Statuses Jira allows next; "" keeps the current one.
  const [moves, setMoves] = useState<JiraTransition[] | null>(null);
  const [moveTo, setMoveTo] = useState(initialMove);
  // Jira said this move needs the time spent: send it with the move.
  const [needTime, setNeedTime] = useState(needsTime);
  useEffect(() => {
    api.jiraTransitions(task.key).then(setMoves, () => setMoves([]));
  }, [task.key]);
  const move = moves?.find((t) => t.id === moveTo);
  const work = useWorkDates(task, !!move && startsWork(task, move));
  const seconds = parseDuration(time);
  const end = endEdit ?? (seconds ? (endTime(start, seconds) ?? "") : "");
  const pastMidnight = !!seconds && !endTime(start, seconds);
  // A start in the lunch break counts from when it ends; a span across it says lunch isn't counted.
  const from = workStart(start);
  const lunch = seconds && end && endEdit === null ? breaksAcross(from, end) : [];
  const perDay = report?.hoursPerDay ?? settings.value?.config.sprint.hoursPerDay ?? 8;
  const rest = day ? restOfDay(day.hours, perDay) : null;
  // With nothing typed, a picked status is just a move (a task can go New → Done with no time).
  const moveOnly = !time.trim() && !!move && !needTime;
  const ok = (moveOnly || (!!seconds && !pastMidnight && /^\d{2}:\d{2}$/.test(start))) && !work.invalid;
  // Dates go with the move only; logging alone leaves them.
  const dates = move ? work.toSend() : null;

  const pickDate = (d: string) => {
    setDate(d);
    setStart(nextStart(report?.days.find((x) => x.date === d)?.entries ?? []));
  };
  const typeTime = (v: string) => (setTime(v), setEndEdit(null));
  const typeEnd = (v: string) => {
    const sec = between(start, v);
    if (sec) typeTime(formatDuration(sec));
    else setEndEdit(v);
  };
  const fail = (message: string) => (setError(message), setBusy(false));
  const send = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    if (moveOnly) {
      try {
        await api.jiraTransition(task.key, move!.id, null, dates);
        toast(`${task.key} → ${move!.toStatus}`, "ok");
        return onClose();
      } catch (e) {
        const msg = asUiError(e).message;
        if (asksForTimeSpent(msg) && !worklogNotOnScreen(msg)) {
          setNeedTime(true);
          document.getElementById("lw-time")?.focus();
          return fail(`Jira needs the time spent to move ${task.key} to ${move!.toStatus}. Enter it above, then press again.`);
        }
        return fail(msg);
      }
    }
    const logged = `Logged ${formatDuration(seconds!)} on ${task.key}`;
    const started = jiraStarted(date, from);
    const note = comment.trim() || null;
    // A screen on the move (often Done) may require "Time Spent": log it inside the move itself.
    if (move && (move.hasScreen || needTime)) {
      try {
        await api.jiraTransition(task.key, move.id, { started, seconds: seconds!, comment: note }, dates);
        toast(`${logged} and moved it to ${move.toStatus}`, "ok");
        return onClose();
      } catch (e) {
        const msg = asUiError(e).message;
        // The screen has no Log Work field: log first, then move, below.
        if (!worklogNotOnScreen(msg)) return fail(msg);
      }
    }
    try {
      await api.jiraLogWork(task.key, started, seconds!, note);
    } catch (e) {
      return fail(asUiError(e).message);
    }
    if (move) {
      try {
        await api.jiraTransition(task.key, move.id, null, dates);
        toast(`${logged} and moved it to ${move.toStatus}`, "ok");
      } catch (e) {
        // The time is logged; only the move failed. Close so it is not logged twice.
        toast(`${logged}, but couldn't move it to ${move.toStatus}: ${asUiError(e).message}`, "error", 10000);
      }
    } else toast(logged, "ok");
    onClose();
  };
  return (
    <Dialog
      title={`Log work on ${task.key}`}
      onClose={onClose}
      footer={
        <>
          {error && (
            <span role="alert" style={{ color: "#b42318", fontSize: "13px" }}>
              {error}
            </span>
          )}
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={!ok || busy} onClick={send}>
            {busy ? (moveOnly ? "Moving…" : "Logging…") : seconds ? `Log ${formatDuration(seconds)}${move ? ` & move to ${move.toStatus}` : ""}` : moveOnly ? `Move to ${move!.toStatus}` : "Log work"}
          </button>
        </>
      }
    >
      <p class="time" style={{ margin: 0 }}>
        {task.title}
      </p>
      <div class="lw-when">
        <div class="field">
          <label for="lw-date">Date</label>
          <input id="lw-date" class="input" type="date" value={date} max={todayKey()} onInput={(e) => e.currentTarget.value && pickDate(e.currentTarget.value)} />
        </div>
        <div class="field">
          <label for="lw-from">From</label>
          <input id="lw-from" class="input" type="time" step={900} value={start} onInput={(e) => (setStart(e.currentTarget.value), setEndEdit(null))} />
        </div>
        <div class="field">
          <label for="lw-to">To</label>
          <input id="lw-to" class="input" type="time" step={900} value={end} style={endEdit !== null || pastMidnight ? { borderColor: "var(--red)" } : undefined} onInput={(e) => typeEnd(e.currentTarget.value)} />
        </div>
      </div>
      <small class="time" style={{ marginTop: "-6px" }}>
        {endEdit !== null ? "\"To\" must be after \"From\"" : pastMidnight ? "A worklog can't run past midnight" : from !== start ? `${start} is lunch: this worklog starts at ${from}` : lunch.length ? `${formatDuration(seconds!)} runs ${from}–${end}; lunch ${lunch.join(", ")} isn't counted` : day ? `You logged ${formatHours(day.hours)} of ${perDay}h that day` : report ? "Outside the active sprint" : ""}
      </small>
      <div class="field">
        <label for="lw-time">Time spent{needTime && move ? ` (Jira needs it for ${move.toStatus})` : ""}</label>
        <input
          id="lw-time"
          class="input"
          autoFocus
          placeholder={move && !needTime ? "Optional when you only move it — 8h, 1h 30m, 1.5" : "8h, 1h 30m, 1.5 — or fill From and To"}
          value={time}
          style={(time && !seconds) || (needTime && !seconds) ? { borderColor: "var(--red)" } : undefined}
          onInput={(e) => typeTime(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && void send()}
        />
        <div class="lw-chips">
          {QUICK_DURATIONS.map((q) => (
            <button key={q} class={`chip-btn ${time === q ? "on" : ""}`} onClick={() => typeTime(q)}>
              {q}
            </button>
          ))}
          <button class={`chip-btn ${seconds === perDay * 3600 ? "on" : ""}`} onClick={() => typeTime(formatDuration(perDay * 3600))}>
            {formatDuration(perDay * 3600)} · full day
          </button>
          {rest && rest !== perDay * 3600 && (
            <button class="chip-btn" title={`Fill the day up to ${perDay}h`} onClick={() => typeTime(formatDuration(rest))}>
              Rest of day · {formatDuration(rest)}
            </button>
          )}
        </div>
      </div>
      <div class="field">
        <label for="lw-comment">Comment (optional)</label>
        <textarea id="lw-comment" class="input" rows={3} placeholder="What you worked on" value={comment} onInput={(e) => setComment(e.currentTarget.value)} />
      </div>
      <div class="field">
        <label>Then move to</label>
        <div class="lw-chips" role="radiogroup" aria-label="Status after logging">
          <button role="radio" aria-checked={moveTo === ""} class={`chip-btn ${moveTo === "" ? "on" : ""}`} onClick={() => setMoveTo("")}>
            Keep {task.status}
          </button>
          {moves === null ? (
            <span class="time">Loading statuses…</span>
          ) : (
            moves.map((t) => (
              <button key={t.id} role="radio" aria-checked={moveTo === t.id} class={`chip-btn ${moveTo === t.id ? "on" : ""}`} title={t.hasScreen ? "Jira may ask for more fields on this one" : t.name} onClick={() => setMoveTo(t.id)}>
                <span class={`sdot cat-${t.toCategory}`}/>
                {t.toStatus}
              </button>
            ))
          )}
        </div>
      </div>
      {move && startsWork(task, move) && <WorkDates work={work} sprintEnd={report?.sprint.endDate} />}
    </Dialog>
  );
}

interface WorkDatesState {
  /** The issue's date fields; `null` while loading. */
  dates: IssueDates | null;
  error: string | null;
  start: string;
  end: string;
  setStart: (v: string) => void;
  setEnd: (v: string) => void;
  /** End before start: the move waits. */
  invalid: boolean;
  /** What to write to Jira with the move. */
  toSend: () => DateInput[] | null;
}

/** The issue's start and end dates, loaded from Jira when `on`, for a move that starts the work. */
function useWorkDates(task: TaskItem, on: boolean): WorkDatesState {
  const [dates, setDates] = useState<IssueDates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  useEffect(() => {
    if (!on || dates) return;
    let live = true;
    api.jiraIssueDates(task.key).then(
      (d) => {
        if (!live) return;
        const init = initialDates(d, task, todayKey());
        setDates(d);
        setStart(init.start);
        setEnd(init.end);
      },
      (e) => live && (setError(asUiError(e).message), setDates({ start: null, end: null })),
    );
    return () => void (live = false);
  }, [on, task.key]);
  const invalid = on && (!dates || !!rangeError(start, end));
  return {
    dates,
    error,
    start,
    end,
    setStart,
    setEnd,
    invalid,
    toSend: () => {
      if (!on || !dates) return null;
      const out = datesToSend(dates, start, end);
      return out.length ? out : null;
    },
  };
}

/** Start and end date inputs, with quick picks for the end counted in working days from the start. */
function WorkDates({ work, sprintEnd }: { work: WorkDatesState; sprintEnd?: string }) {
  const { dates, start, end } = work;
  if (!dates) return <p class="time" style={{ margin: 0 }}>Loading the issue's dates…</p>;
  const from = start || todayKey();
  const picks: [string, string][] = [
    ["+1 day", addWorkDays(from, 1)],
    ["+2 days", addWorkDays(from, 2)],
    ["+3 days", addWorkDays(from, 3)],
    ["End of week", endOfWeek(from)],
  ];
  if (sprintEnd && sprintEnd >= from) picks.push(["Sprint end", sprintEnd]);
  const bad = rangeError(start, end);
  const missing = [!dates.start && "start", !dates.end && "end"].filter(Boolean);
  return (
    <div class="sw-box">
      <div class="sw-dates">
        <div class="field">
          <label for="sw-start">{dates.start?.name ?? "Start date"}</label>
          <input id="sw-start" class="input" type="date" value={start} disabled={!dates.start} onInput={(e) => work.setStart(e.currentTarget.value)} />
          <div class="lw-chips">
            <button class={`chip-btn ${start === todayKey() ? "on" : ""}`} disabled={!dates.start} onClick={() => work.setStart(todayKey())}>
              Today
            </button>
          </div>
        </div>
        <div class="field">
          <label for="sw-end">{dates.end?.name ?? "End date"}</label>
          <input id="sw-end" class="input" type="date" value={end} min={start || undefined} disabled={!dates.end} style={bad ? { borderColor: "var(--red)" } : undefined} onInput={(e) => work.setEnd(e.currentTarget.value)} />
          <div class="lw-chips">
            {picks.map(([label, value]) => (
              <button key={label} class={`chip-btn ${end === value ? "on" : ""}`} disabled={!dates.end} title={shortDate(value)} onClick={() => work.setEnd(value)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <small class="time" style={bad || work.error ? { color: "#b42318" } : undefined}>
        {work.error
          ? `Couldn't read the dates: ${work.error}. The move still works without them.`
          : bad
            ? bad
            : missing.length === 2
              ? "This issue has no start or end date field you can edit, so only the status changes."
              : missing.length === 1
                ? `This issue has no ${missing[0]} date field you can edit; the other is saved to Jira.`
                : `Saved to Jira's "${dates.start!.name}" and "${dates.end!.name}" before the move.`}
      </small>
    </div>
  );
}

/** To Do → In Progress: pick when the work starts and ends, then move. */
function StartWorkDialog({ task, move, sprintEnd, onClose, onNeedsTime }: { task: TaskItem; move: JiraTransition; sprintEnd?: string; onClose: () => void; onNeedsTime: (t: JiraTransition) => void }) {
  const work = useWorkDates(task, true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (withDates: boolean) => {
    if (busy || (withDates && work.invalid)) return;
    setBusy(true);
    setError(null);
    const dates = withDates ? work.toSend() : null;
    try {
      await api.jiraTransition(task.key, move.id, null, dates);
      const span = dates && work.start && work.end ? ` · ${shortDate(work.start)} – ${shortDate(work.end)}` : "";
      toast(`${task.key} → ${move.toStatus}${span}`, "ok");
      onClose();
    } catch (e) {
      const msg = asUiError(e).message;
      setBusy(false);
      if (asksForTimeSpent(msg) && !worklogNotOnScreen(msg)) {
        toast(`Jira needs the time spent to move ${task.key} to ${move.toStatus}`, "info");
        return onNeedsTime(move);
      }
      setError(move.hasScreen ? `${msg} This status may need more fields: change it in Jira.` : msg);
    }
  };
  return (
    <Dialog
      title={`Start ${task.key}`}
      onClose={onClose}
      footer={
        <>
          {error && (
            <span role="alert" style={{ color: "#b42318", fontSize: "13px" }}>
              {error}
            </span>
          )}
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn ghost sm" disabled={busy} title="Change only the status" onClick={() => go(false)}>
            Skip dates
          </button>
          <button class="btn sm" disabled={busy || work.invalid} onClick={() => go(true)}>
            {busy ? "Moving…" : `Move to ${move.toStatus}`}
          </button>
        </>
      }
    >
      <p class="time" style={{ margin: 0 }}>
        {task.title}
      </p>
      <div class="sw-flow" aria-label={`${task.status} to ${move.toStatus}`}>
        <span class="pill grey">{task.status}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
        <span class="pill blue">{move.toStatus}</span>
      </div>
      <WorkDates work={work} sprintEnd={sprintEnd} />
    </Dialog>
  );
}

/**
 * Move an issue to another status; the change is checked against the workflow first. When Jira
 * wants the time spent for it, `onNeedsTime` opens the log dialog with this move picked.
 */
async function moveIssue(task: TaskItem, t: JiraTransition, onNeedsTime?: (t: JiraTransition) => void): Promise<boolean> {
  try {
    const moved = await api.jiraTransition(task.key, t.id);
    toast(`${task.key} → ${moved.toStatus}`, "ok");
    return true;
  } catch (e) {
    const err = asUiError(e);
    if (onNeedsTime && asksForTimeSpent(err.message) && !worklogNotOnScreen(err.message)) {
      toast(`Jira needs the time spent to move ${task.key} to ${t.toStatus}`, "info");
      onNeedsTime(t);
      return true;
    }
    // A transition with a screen may need fields only Jira can ask for.
    toast(t.hasScreen ? `${err.message} This status may need more fields: change it in Jira.` : err.message, "error", 8000);
    return false;
  }
}

/** The status pill, as a menu of the statuses Jira allows next. */
function StatusMenu({ task, onNeedsTime, onStart }: { task: TaskItem; onNeedsTime: (t: JiraTransition) => void; onStart: (t: JiraTransition) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<JiraTransition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setOpen(false);
    setList(null);
  }, [task.key, task.status]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => !(e.target as HTMLElement).closest(".st-menu") && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => (window.removeEventListener("keydown", onKey), window.removeEventListener("mousedown", onDown));
  }, [open]);
  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    setError(null);
    try {
      setList(await api.jiraTransitions(task.key));
    } catch (e) {
      setError(asUiError(e).message);
    }
  };
  const pick = async (t: JiraTransition) => {
    if (startsWork(task, t)) return (setOpen(false), onStart(t));
    setBusy(true);
    if (await moveIssue(task, t, onNeedsTime)) setOpen(false);
    setBusy(false);
  };
  return (
    <span class="st-menu">
      <button class={`pill ${CAT_PILL[task.statusCategory]} st-btn`} aria-haspopup="menu" aria-expanded={open} title="Change status" disabled={busy} onClick={toggle}>
        {busy ? "Moving…" : task.status}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div class="pop st-pop" role="menu" aria-label={`Change status of ${task.key}`}>
          {error ? (
            <p class="st-note" style={{ color: "#b42318" }}>
              {error}
            </p>
          ) : !list ? (
            <p class="st-note">Loading statuses…</p>
          ) : list.length === 0 ? (
            <p class="st-note">No status change is open to you here. Try it in Jira.</p>
          ) : (
            list.map((t) => (
              <button key={t.id} class="um" role="menuitem" disabled={busy} onClick={() => pick(t)}>
                <span class={`sdot cat-${t.toCategory}`} />
                <span style={{ flex: 1 }}>{t.toStatus}</span>
                {t.name !== t.toStatus && <small class="muted">{t.name}</small>}
              </button>
            ))
          )}
          <div class="um-sep" role="separator" />
          <button class="um" role="menuitem" onClick={() => (setOpen(false), openExternal(task.url))}>
            Open in Jira
          </button>
        </div>
      )}
    </span>
  );
}

/** "All 4 subtasks are done · Move to Done": for stories and epics whose status lags behind. */
function StatusHintBox({ task, hint, onNeedsTime, onStart }: { task: TaskItem; hint: StatusHint | null; onNeedsTime: (t: JiraTransition) => void; onStart: (t: JiraTransition) => void }) {
  const [busy, setBusy] = useState(false);
  if (!hint) return null;
  const label = hint.target === "done" ? "Done" : "In Progress";
  const apply = async () => {
    setBusy(true);
    try {
      const t = transitionFor(await api.jiraTransitions(task.key), hint.target);
      if (!t) toast(`Jira offers no move to ${label} from "${task.status}". Change it in Jira.`, "info", 8000);
      else if (startsWork(task, t)) onStart(t);
      else await moveIssue(task, t, onNeedsTime);
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
    setBusy(false);
  };
  return (
    <div class={`st-hint ${hint.target}`}>
      <span>
        {hint.reason}, but {task.key} is still <b>{task.status}</b>.
      </span>
      <button class="btn sm" disabled={busy} onClick={apply}>
        {busy ? "Moving…" : `Move to ${label}`}
      </button>
    </div>
  );
}

function MyLogs({ report, taskKey }: { report: SprintReport | null; taskKey: string }) {
  const logs = myLogs(report, taskKey);
  return (
    <div class="tile">
      <span>Your logs</span>
      {!report ? (
        <small style={{ display: "block", marginTop: "8px" }}>Set up Sprint to see your hours by day</small>
      ) : logs.length === 0 ? (
        <strong style={{ fontSize: "15px", fontWeight: 500, lineHeight: 1.7 }}>None this sprint</strong>
      ) : (
        <strong style={{ fontSize: "15px", fontWeight: 500, lineHeight: 1.7 }}>
          {logs.slice(-3).map((l) => (
            <div key={l.date}>
              {weekdayShort(l.weekday)} {shortDate(l.date)}: {formatHours(l.hours)}
            </div>
          ))}
          {logs.length > 3 && <small>and {logs.length - 3} more days</small>}
        </strong>
      )}
    </div>
  );
}

function FteToday({ report, gitlab, taskKey }: { report: SprintReport | null; gitlab?: GitLabData; taskKey: string }) {
  const fte = report?.totals.fteToday;
  const today = todayKey();
  const pushes = gitlab ? pushesForKeyOn(gitlab.pushes, taskKey, today, (iso) => todayKey(new Date(iso))) : [];
  const unknown = fte === null || fte === undefined || report?.fteAvailable === false;
  const verdict = unknown ? { text: "Unknown", color: "var(--muted)" } : fte >= 1 ? { text: "Met", color: "#027a48" } : { text: formatFte(fte), color: "#b54708" };
  return (
    <div class="tile">
      <span>FTE today</span>
      <strong style={{ color: verdict.color }}>{verdict.text}</strong>
      <small>
        {report?.fteAvailable === false ? (report.fteNote ?? "GitLab push data is missing") : pushes[0] ? `pushed ${pushes[0].branch} at ${clockTime(pushes[0].at)}` : `no push mentioning ${taskKey} today`}
      </small>
    </div>
  );
}

// ---------- merge flow ----------

type StepState = "done" | "cur" | "pend" | "warn";
interface Step {
  state: StepState;
  title: string;
  code?: string;
  status: string;
  statusColor: string;
  body: preact.ComponentChildren;
}

function MergeFlow({ task, git, gitlab, jira, onSelect }: { task: TaskItem; git: TaskGitView; gitlab: GitLabData; jira: JiraData; onSelect: (key: string) => void }) {
  const steps: Step[] = [];
  const branch = git.branches[0];
  const openMr = git.mrs.find((m) => m.mr.state === "opened");
  const merged = git.mrs.find((m) => m.mr.state === "merged");
  const mrRef = openMr ?? merged;
  const epic = git.epic;
  const viaEpic = !!epic?.flow.crBranch && mrRef?.mr.targetBranch === epic.flow.crBranch;

  // A story has no branch of its own: its subtasks do (feature branches into the epic's CR).
  // Only a story without subtasks that was coded on its own branch keeps the branch steps.
  const subtasks = task.level === "standard" ? childrenOf(task, jira).filter((c) => c.level === "subtask") : [];
  const ownCode = git.branches.length > 0 || git.mrs.length > 0;
  const asStory = task.level === "standard" && (subtasks.length > 0 || !ownCode);
  if (asStory) {
    const sub = subtasksGit(subtasks, jira, gitlab);
    const n = sub.rows.length;
    steps.push({
      state: n > 0 && sub.merged === n ? "done" : "cur",
      title: "Code on subtask branches",
      code: n ? `${sub.merged}/${n} merged` : undefined,
      status: !n ? "No subtasks" : sub.merged === n ? "All merged" : `${sub.merged} of ${n} merged${sub.started > sub.merged ? `, ${sub.started - sub.merged} in progress` : ""}`,
      statusColor: n > 0 && sub.merged === n ? "#027a48" : "var(--blue-2)",
      body: n ? (
        <ul class="todo sub-git">
          {sub.rows.map((r) => (
            <li key={r.task.key} class={r.merged ? "ok" : "no"}>
              <button class="crumb sub" title={`Open ${r.task.key}`} onClick={() => onSelect(r.task.key)}>
                {r.task.key}
              </button>
              <span class="sub-t">{r.task.title}</span>
              <span class={`pill ${r.chip ? TONE_PILL[r.chip.tone] : "grey"}`}>{r.chip?.text ?? "No branch yet"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-2)" }}>
          A story has no branch of its own: code goes on its subtasks&apos; feature branches. Add subtasks to {task.key} in Jira.
        </p>
      ),
    });
  } else if (task.level !== "epic") {
    const lastPush = branch ? gitlab.pushes.find((p) => p.branch === branch.name) : undefined;
    steps.push({
      state: branch || mrRef ? "done" : "cur",
      title: "Code on branch",
      code: branch?.name ?? mrRef?.mr.sourceBranch,
      status: branch ? `${branch.commits ? `${branch.commits} commits pushed, ` : "pushed "}${clockTime(branch.lastPushAt)}` : mrRef ? "On GitLab" : "No branch yet",
      statusColor: branch || mrRef ? "#027a48" : "var(--blue-2)",
      body: (
        <>
          {branch ? (
            <dl class="kv">
              {branch.project && (
                <>
                  <dt>Repo</dt>
                  <dd>
                    <span class="code">{branch.project}</span>
                  </dd>
                </>
              )}
              {lastPush?.commitTitle && (
                <>
                  <dt>Last commit</dt>
                  <dd>{lastPush.commitTitle}</dd>
                </>
              )}
              <dt>Last push</dt>
              <dd>{relativeTime(branch.lastPushAt)}</dd>
            </dl>
          ) : (
            <p style={{ margin: 0, color: "var(--ink-2)" }}>
              Create a branch whose name contains <span class="code">{task.key}</span> and push it. TG Dock finds it in the last 60 days.
            </p>
          )}
          <div class="row-act">
            <button class="btn ghost sm" onClick={() => copyText(task.key)}>
              Copy {task.key}
            </button>
          </div>
        </>
      ),
    });

    if (mrRef) {
      const { mr, mine } = mrRef;
      const isMerged = mr.state === "merged";
      const approvals = mine?.approvals;
      const lb = mine?.linearbOpen ?? 0;
      const left = [
        mine?.pipeline && mine.pipeline.status !== "success",
        mr.hasConflicts,
        lb > 0,
        approvals && (approvals.left ?? 0) > 0,
      ].filter(Boolean).length;
      steps.push({
        state: isMerged ? "done" : mr.hasConflicts ? "warn" : "cur",
        title: `MR !${mr.iid} into ${viaEpic ? "the epic branch" : mr.targetBranch}`,
        code: `!${mr.iid} → ${mr.targetBranch}`,
        status: isMerged
          ? `Merged ${mr.mergedAt ? relativeTime(mr.mergedAt) : ""}`.trim()
          : [approvals?.required ? `${approvals.approvedBy.length}/${approvals.required} approved` : "", lb ? `${lb} LinearB comments` : "", mr.hasConflicts ? "has conflicts" : ""].filter(Boolean).join(", ") || "Open",
        statusColor: isMerged ? "#027a48" : mr.hasConflicts ? "#b54708" : "var(--blue-2)",
        body: isMerged ? (
          <p style={{ margin: 0, color: "var(--ink-2)" }}>
            Merged into <span class="code">{mr.targetBranch}</span>.
          </p>
        ) : (
          <>
            <h3>{left ? `${left} ${left === 1 ? "thing" : "things"} left on this step` : "Ready to merge"}</h3>
            <ul class="todo">
              {mine?.pipeline && (
                <li class={mine.pipeline.status === "success" ? "ok" : mine.pipeline.status === "failed" ? "bad" : "no"}>
                  Pipeline {mine.pipeline.status === "success" ? "passed" : mine.pipeline.status === "failed" ? "failed" : mine.pipeline.status}
                </li>
              )}
              <li class={mr.hasConflicts ? "bad" : "ok"}>{mr.hasConflicts ? `Conflicts with ${mr.targetBranch}` : `No conflicts with ${mr.targetBranch}`}</li>
              {mine && <li class={lb ? "bad" : "ok"}>{lb ? `${lb} unresolved LinearB comments` : "No open LinearB comments"}</li>}
              {approvals && (approvals.required ?? 0) > 0 && (
                <li class={approvals.left ? "no" : "ok"}>
                  Approve {approvals.approvedBy.length} / {approvals.required}
                  {(approvals.left ?? 0) > 0 && mine?.reviewers.length ? <small> waiting on {mine.reviewers.map((r) => r.name).join(", ")}</small> : null}
                </li>
              )}
            </ul>
            <div class="row-act">
              {lb > 0 && mine && (
                <button
                  class="btn violet sm"
                  onClick={() => {
                    navigate("review");
                    focusItem("review", `${mine.projectId}:${mine.iid}`);
                  }}
                >
                  <Glyph name="bot" size={16} />
                  Review and fix {lb} comments with AI
                </button>
              )}
              <button
                class="btn ghost sm"
                onClick={() => {
                  if (mine) {
                    navigate("mr");
                    focusItem("mr", `${mine.projectId}:${mine.iid}`);
                  } else void openExternal(mr.url);
                }}
              >
                Open MR !{mr.iid}
              </button>
            </div>
          </>
        ),
      });
    } else {
      steps.push({
        state: "pend",
        title: "Merge request",
        status: "No MR yet",
        statusColor: "var(--muted)",
        body: <p style={{ margin: 0, color: "var(--ink-2)" }}>No MR mentions {task.key} yet.</p>,
      });
    }
  }

  if (epic?.flow.crBranch) {
    const f = epic.flow;
    const done = f.state === "merged";
    steps.push({
      state: done ? "done" : f.hasConflict ? "warn" : f.state === "open" || f.state === "resolving" ? "cur" : "pend",
      title: `Epic into ${f.target ?? "develop"}`,
      code: `${f.mr ? `!${f.mr.iid} ` : ""}${f.crBranch} → ${f.target ?? "develop"}`,
      status: done ? "Merged" : f.hasConflict ? "Has conflicts" : f.state === "resolving" ? "Resolving conflicts" : f.state === "open" ? "MR open" : "No MR yet",
      statusColor: done ? "#027a48" : f.hasConflict ? "#b54708" : "var(--muted)",
      body: (
        <>
          {f.childMrs.length > 0 ? (
            <>
              <p style={{ margin: 0, color: "var(--ink-2)" }}>MRs into the epic branch:</p>
              <ul class="todo" style={{ marginTop: "8px" }}>
                {f.childMrs.slice(0, 6).map((m) => (
                  <li key={m.iid} class={m.state === "merged" ? "ok" : "no"}>
                    !{m.iid} {m.title} <small>{m.state === "merged" ? "merged" : "open"}</small>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p style={{ margin: 0, color: "var(--ink-2)" }}>No MRs into {f.crBranch} yet.</p>
          )}
          {f.resolveMr && (
            <p style={{ margin: "8px 0 0", color: "var(--ink-2)" }}>
              Conflict fix in <span class="code">{f.resolveMr.sourceBranch}</span>, MR !{f.resolveMr.iid} {f.resolveMr.state === "merged" ? "merged" : "open"}.
            </p>
          )}
          {f.mr && (
            <div class="row-act">
              <button class="btn ghost sm" onClick={() => openExternal(f.mr!.url)}>
                Open MR !{f.mr.iid}
              </button>
            </div>
          )}
        </>
      ),
    });
  }

  const target = epic?.flow.target ?? mrRef?.mr.targetBranch ?? "develop";
  steps.push({
    state: "pend",
    title: "Deploy",
    code: "dev → uat → prod",
    status: `New tag from ${target}`,
    statusColor: "var(--muted)",
    body: (
      <>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>
          Once merged, create a tag from <span class="code">{target}</span> on the Deploy screen.
        </p>
        <div class="row-act">
          <button class="btn ghost sm" onClick={() => navigate("deploy")}>
            <Glyph name="rocket" size={16} />
            Open Deploy
          </button>
        </div>
      </>
    ),
  });

  const curIdx = Math.max(
    0,
    steps.findIndex((s) => s.state !== "done"),
  );
  if (steps[curIdx] && steps[curIdx].state === "pend") steps[curIdx].state = "cur";
  const [open, setOpen] = usePersistentState<number | null>(`tasks.flow.${task.key}`, null);
  const picked = open ?? curIdx;
  const cur = steps[curIdx];

  return (
    <details class="desc flowbox" open>
      <summary>
        <Chev size={16} class="chev-i" />
        Merge flow{" "}
        <small>
          step {curIdx + 1} of {steps.length}: {cur.title.toLowerCase()}
        </small>
      </summary>
      <div style={{ padding: "4px 16px 16px" }}>
        <div class="flow">
          {steps.map((s, i) => (
            <div key={i} class={`fstep ${s.state === "warn" ? "pend warn" : s.state} ${i === picked ? "picked" : ""}`}>
              <span class="fnode">
                {s.state === "done" ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <div class="fcard">
                {i === curIdx && s.state === "cur" && (
                  <svg class="ants" aria-hidden="true">
                    <rect />
                  </svg>
                )}
                <button class="fhead" aria-expanded={i === picked} onClick={() => setOpen(i === picked ? -1 : i)}>
                  <span class="ft">
                    {i === curIdx && <span class="here">You are here</span>}
                    <b>{s.title}</b>
                    {s.code && <span class="code">{s.code}</span>}
                  </span>
                  <span class="st" style={{ color: s.statusColor }}>
                    {s.status}
                  </span>
                  <Chev class="chev-i" />
                </button>
                <div class="fdetail">{s.body}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </details>
  );
}
