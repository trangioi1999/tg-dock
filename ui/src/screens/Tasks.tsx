// "Công việc": my Jira tasks as Epic → US → sub-task (or a flat list), the selected task's detail
// (time logged, my logs, today's FTE, Git by Jira key, LinearB, newest pipeline), and my open MRs.

import { useMemo } from "preact/hooks";
import type { GitLabData } from "../bindings/GitLabData";
import type { JiraData } from "../bindings/JiraData";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { SourceId } from "../bindings/SourceId";
import type { SprintReport } from "../bindings/SprintReport";
import type { TaskItem } from "../bindings/TaskItem";
import { Ago, EmptyBox, IconButton, PipelineBadge, SourceView, StatusBadge, copyText, openExternal, pipelineMeta, useFocusRequest, usePersistentState } from "../components/common";
import { Icon } from "../components/icons";
import { Header, Segmented, SyncPill, Tabs } from "../components/layout";
import { focusItem } from "../components/Palette";
import { dueInfo, dueLabel, todayKey } from "../lib/due";
import { clockTime, dateTime, formatHours, formatNumber, shortDate, weekdayShort } from "../lib/format";
import { pushesForKeyOn, type EpicFlow, type GitTone } from "../lib/gitLinks";
import { flowPill, pipelineText, rowGitChip, taskGitView, type TaskGitView } from "../lib/taskGit";
import { ancestorsOf, buildRows, myLogs, progressOf, tabCounts, timeOf, typeLabel, type Row, type TaskTab, type TaskView } from "../lib/taskTree";
import { board, navigate, refresh, toast } from "../store";
import { asUiError } from "../api";

const SOURCES: SourceId[] = ["jira", "gitlab", "sprint"];
const TONE_PILL: Record<GitTone, string> = { ok: "ok", run: "accent", warn: "warn", err: "err", none: "" };

function reload(sources: SourceId[] = SOURCES) {
  refresh(sources).catch((e) => toast(asUiError(e).message, "error"));
}

export function Tasks() {
  const b = board.value;
  const [tab, setTab] = usePersistentState<TaskTab>("tasks.tab", "mine");
  const [view, setView] = usePersistentState<TaskView>("tasks.view", "tree");
  const [selected, setSelected] = usePersistentState<string | null>("tasks.selected", null);
  useFocusRequest("task", (key) => {
    setSelected(key);
    setTab("sprint");
  });
  const jira = b?.jira.data;
  const today = todayKey();
  const counts = jira ? tabCounts(jira, today) : undefined;
  const report = b?.sprint.data ?? null;

  const subtitle = [
    report ? `${report.sprint.name} · còn ${report.totals.remainingWorkDays} ngày làm việc` : undefined,
    jira ? `${jira.mine.length} task giao cho bạn` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Header
        title="Công việc"
        subtitle={subtitle || "Task Jira, nhánh và MR theo mã task"}
        right={<SyncPill sources={SOURCES} onRefresh={() => reload()} />}
        tabs={
          <Tabs<TaskTab>
            label="Nhóm task"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "mine", label: "Task của tôi", count: counts?.mine, tone: "accent" },
              { id: "due", label: "Đến hạn", count: counts?.due, tone: counts?.due ? "warn" : undefined },
              { id: "sprint", label: "Cả sprint", count: counts?.sprint },
            ]}
          />
        }
        tabsRight={
          <div class="row">
            <span class="muted small">Hiển thị</span>
            <Segmented<TaskView>
              label="Kiểu hiển thị"
              value={view}
              onChange={setView}
              options={[
                { id: "tree", label: "Cây", icon: "tree" },
                { id: "list", label: "Danh sách", icon: "list" },
              ]}
            />
          </div>
        }
      />
      <div class="content">
        <SourceView state={b?.jira} title="task Jira" tokenTab="jira" onRetry={() => reload(["jira"])}>
          {(data: JiraData) => (
            <TasksBody data={data} tab={tab} view={view} selected={selected} onSelect={setSelected} report={report} gitlab={b?.gitlab.data} gitlabStatus={b?.gitlab.status} />
          )}
        </SourceView>
      </div>
    </>
  );
}

function TasksBody(props: {
  data: JiraData;
  tab: TaskTab;
  view: TaskView;
  selected: string | null;
  onSelect: (key: string | null) => void;
  report: SprintReport | null;
  gitlab?: GitLabData;
  gitlabStatus?: string;
}) {
  const { data, gitlab } = props;
  const [query, setQuery] = usePersistentState("tasks.query", "");
  const [collapsed, setCollapsed] = usePersistentState<Record<string, boolean>>("tasks.collapsed", {});
  const today = todayKey();
  const rows = useMemo(() => buildRows(data, { tab: props.tab, view: props.view, query, collapsed, today }), [data, props.tab, props.view, query, collapsed, today]);
  const gitViews = useMemo(() => {
    const out = new Map<string, TaskGitView>();
    if (!gitlab) return out;
    for (const row of rows) if (row.task && row.task.level !== "epic") out.set(row.task.key, taskGitView(row.task, data, gitlab));
    return out;
  }, [rows, gitlab, data]);

  const selectedTask = (props.selected && data.issues[props.selected]) || data.issues[rows.find((r) => r.task && data.mine.includes(r.task.key))?.id ?? ""];
  const epics = data.tree.filter((n) => data.issues[n.key]?.level === "epic").length;
  const toggle = (row: Row) => setCollapsed({ ...collapsed, [row.id]: row.expanded });

  return (
    <div class="split tasks">
      <div class="pane tasks-left">
        <div class="tasks-toolbar">
          <div class="search-box">
            <Icon name="search" size={14} class="muted" />
            <input class="bare" type="search" placeholder="Tìm theo mã hoặc tiêu đề…" aria-label="Tìm task" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          </div>
        </div>
        <div class="tasks-caption small muted">
          <span class="grow">
            {props.report ? `${props.report.sprint.name} · ` : ""}
            {epics} epic · {data.mine.length} task
          </span>
          <span>Đã log / ước tính</span>
        </div>
        <div class="tasks-list" role={props.view === "tree" ? "tree" : "list"} aria-label="Task Jira">
          {data.mine.length === 0 ? (
            <EmptyBox title="Không có task nào khớp JQL">
              <p class="small">Bạn đã xong việc, hoặc JQL đang lọc quá chặt.</p>
            </EmptyBox>
          ) : rows.length === 0 ? (
            <EmptyBox icon="search" title="Không có task nào khớp bộ lọc.">
              {query && (
                <button class="btn secondary small" onClick={() => setQuery("")}>
                  Xóa tìm kiếm
                </button>
              )}
            </EmptyBox>
          ) : (
            rows.map((row) =>
              row.group ? (
                <div key={row.id} class="tree-row group-row" role="treeitem" aria-expanded={row.expanded} onClick={() => toggle(row)}>
                  <Icon name={row.expanded ? "chevronDown" : "chevronRight"} size={14} class="muted" />
                  <span class="strong">{row.group.label}</span>
                  <span class="count">{row.group.count}</span>
                </div>
              ) : (
                <TaskRow
                  key={row.id}
                  row={row}
                  data={data}
                  git={gitViews.get(row.id)}
                  selected={selectedTask?.key === row.id}
                  onSelect={() => props.onSelect(row.id)}
                  onToggle={() => toggle(row)}
                />
              ),
            )
          )}
        </div>
        <OpenMrs gitlab={gitlab} />
      </div>
      <div class="pane">
        {selectedTask ? (
          <TaskDetail task={selectedTask} data={data} gitlab={gitlab} gitlabStatus={props.gitlabStatus} report={props.report} />
        ) : (
          <EmptyBox icon="list" title="Chọn một task để xem chi tiết" />
        )}
      </div>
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

  return (
    <div
      class={`tree-row ${leaf ? "leaf" : "parent"} ${props.selected ? "selected" : ""} ${!mine && leaf ? "dim" : ""}`}
      style={{ paddingLeft: `${10 + row.depth * 22}px` }}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-selected={props.selected}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      onClick={props.onSelect}
    >
      {row.hasChildren ? (
        <button
          class="tree-toggle"
          aria-label={`${row.expanded ? "Thu gọn" : "Mở rộng"} ${task.key}`}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle();
          }}
        >
          <Icon name={row.expanded ? "chevronDown" : "chevronRight"} size={14} />
        </button>
      ) : (
        <span class={`status-dot ${task.statusCategory}`} title={task.status} />
      )}
      <div class="grow min0">
        <div class="tree-title">
          {!leaf && <span class={`level level-${task.level === "epic" ? "epic" : "story"}`}>{typeLabel(task).toUpperCase()}</span>}
          <span class="mono muted key">{task.key}</span>
          <span class={`ellipsis ${leaf ? "" : "strong"}`}>{task.title}</span>
        </div>
        {leaf && (
          <div class="list-meta">
            <StatusBadge status={task.status} category={task.statusCategory} />
            {due && <span class={`pill ${due.state === "overdue" ? "err" : due.state === "today" ? "warn" : ""}`}>{dueLabel(due, task.dueDate!)}</span>}
            {linearb && <span class="pill purple">LinearB · {linearb.count}</span>}
            {chip && !linearb && <span class={`pill ${TONE_PILL[chip.tone]}`}>{chip.text}</span>}
            {!mine && task.assignee && <span class="small muted">{task.assignee}</span>}
          </div>
        )}
      </div>
      {progress && progress.total > 0 && task.level === "epic" && (
        <span class="small muted nowrap">
          {progress.done}/{progress.total} xong
        </span>
      )}
      <span class="tree-time nowrap" title="Đã log / ước tính (mọi người)">
        {spent || estimate ? `${formatHours(spent)} / ${formatHours(estimate)}` : "—"}
      </span>
    </div>
  );
}

function OpenMrs({ gitlab }: { gitlab?: GitLabData }) {
  if (!gitlab) return null;
  const mrs = gitlab.mergeRequests;
  return (
    <div class="tasks-foot">
      <div class="row">
        <span class="strong grow">MR đang mở · {mrs.length}</span>
        <button class="link-btn" onClick={() => navigate("mr")}>
          Xem tất cả
        </button>
      </div>
      {mrs.length === 0 ? (
        <p class="small muted">Không có MR nào đang mở mà bạn là tác giả hoặc được giao.</p>
      ) : (
        mrs.slice(0, 4).map((mr) => <OpenMrRow key={mr.id} mr={mr} />)
      )}
    </div>
  );
}

function OpenMrRow({ mr }: { mr: MergeRequestItem }) {
  const status = mr.pipeline?.status ?? "none";
  const meta = pipelineMeta(status);
  const p = pipelineText(mr.pipeline?.status);
  return (
    <button
      class="mr-mini"
      onClick={() => {
        navigate("mr");
        focusItem("mr", `${mr.projectId}:${mr.iid}`);
      }}
      title={mr.reference}
    >
      <span class={`pipe-icon p-${status}`} title={meta.label}>
        <Icon name={meta.icon} size={12} />
      </span>
      <span class="mono">!{mr.iid}</span>
      <span class="ellipsis grow">{mr.title}</span>
      {mr.linearbOpen > 0 ? <span class="small purple-fg nowrap">LinearB {mr.linearbOpen}</span> : <span class="small muted nowrap">{p?.text ?? meta.label}</span>}
    </button>
  );
}

// ---------- detail ----------

function TaskDetail(props: { task: TaskItem; data: JiraData; gitlab?: GitLabData; gitlabStatus?: string; report: SprintReport | null }) {
  const { task, data, gitlab, report } = props;
  const ancestors = ancestorsOf(task, data);
  const due = dueInfo(task, todayKey());
  const mine = data.mine.includes(task.key);
  const { spent, estimate } = timeOf(task);
  const git = gitlab ? taskGitView(task, data, gitlab) : undefined;
  const assigned = mine ? "giao cho bạn" : task.assignee ? `giao cho ${task.assignee}` : "chưa giao";

  return (
    <div class="detail-pad stack-16" aria-live="polite">
      <div class="stack-8">
        <nav class="crumbs small" aria-label="Thuộc">
          <Icon name="key" size={13} class="accent-fg" />
          {ancestors.map((a) => (
            <span key={a.key} class="mono muted">
              {a.key} ›
            </span>
          ))}
          <span class="mono">{task.key}</span>
        </nav>
        <h2 class="detail-title">{task.title}</h2>
        <div class="row wrap">
          <StatusBadge status={task.status} category={task.statusCategory} />
          {due && (
            <span class={`pill ${due.state === "overdue" ? "err" : due.state === "today" ? "warn" : ""}`}>
              Hạn {shortDate(task.dueDate!)}
              {due.state === "overdue" ? " · quá hạn" : ""}
            </span>
          )}
          <span class="muted small">
            {typeLabel(task)} · {assigned}
          </span>
          <span class="grow" />
          <button class="btn secondary" onClick={() => openExternal(task.url)}>
            Mở trên Jira <Icon name="external" size={13} />
          </button>
          <IconButton icon="copy" label={`Copy mã ${task.key}`} onClick={() => copyText(task.key)} />
        </div>
      </div>

      <div class="stat-grid">
        <div class="card stat">
          <div class="stat-label">Đã log / ước tính</div>
          <div class="stat-value">
            {formatHours(spent)} / {estimate ? formatHours(estimate) : "—"}
          </div>
          {estimate > 0 && (
            <div class={`bar ${spent > estimate ? "over" : ""}`} style={{ marginTop: "10px" }}>
              <span style={{ width: `${Math.min(100, (spent / estimate) * 100)}%` }} />
            </div>
          )}
        </div>
        <MyLogs report={report} taskKey={task.key} />
        <FteToday report={report} gitlab={gitlab} taskKey={task.key} />
      </div>

      <GitCard task={task} git={git} gitlab={gitlab} gitlabStatus={props.gitlabStatus} />

      {git?.pipeline && (
        <section class="card card-pad stack-8">
          <h3 class="card-title">Pipeline gần nhất · {git.pipeline.project}</h3>
          <div class="row wrap">
            <PipelineBadge pipeline={git.pipeline.item} />
            <code class="mono small">{git.pipeline.item.ref}</code>
            <button class="link-btn mono small" onClick={() => openExternal(git.pipeline!.item.url)}>
              #{git.pipeline.item.id}
            </button>
            <span class="muted small" title={dateTime(git.pipeline.item.updatedAt)}>
              <Ago iso={git.pipeline.item.updatedAt} /> · {clockTime(git.pipeline.item.updatedAt)}
            </span>
          </div>
        </section>
      )}
    </div>
  );
}

function MyLogs({ report, taskKey }: { report: SprintReport | null; taskKey: string }) {
  const logs = myLogs(report, taskKey);
  return (
    <div class="card stat">
      <div class="stat-label">Bạn log</div>
      {!report ? (
        <p class="small muted" style={{ marginTop: "8px" }}>
          Cần cấu hình Sprint để xem giờ bạn log theo ngày.
        </p>
      ) : logs.length === 0 ? (
        <p class="small muted" style={{ marginTop: "8px" }}>
          Chưa log trong sprint này.
        </p>
      ) : (
        <ul class="plain stack-4" style={{ marginTop: "8px" }}>
          {logs.slice(-3).map((l) => (
            <li key={l.date}>
              {weekdayShort(l.weekday)} {shortDate(l.date)} · {formatHours(l.hours)}
            </li>
          ))}
          {logs.length > 3 && <li class="small muted">và {logs.length - 3} ngày khác</li>}
        </ul>
      )}
    </div>
  );
}

function FteToday({ report, gitlab, taskKey }: { report: SprintReport | null; gitlab?: GitLabData; taskKey: string }) {
  const fte = report?.totals.fteToday;
  const today = todayKey();
  const pushes = gitlab ? pushesForKeyOn(gitlab.pushes, taskKey, today, (iso) => todayKey(new Date(iso))) : [];
  const verdict = fte === null || fte === undefined ? { text: "Chưa rõ", cls: "muted" } : fte >= 1 ? { text: "Đạt", cls: "ok-fg" } : { text: formatNumber(fte), cls: "warn-fg" };
  return (
    <div class="card stat">
      <div class="stat-label">FTE hôm nay</div>
      <div class={`stat-value ${verdict.cls}`}>{report?.fteAvailable === false ? "Chưa rõ" : verdict.text}</div>
      <p class="small muted" style={{ marginTop: "6px" }}>
        {report?.fteAvailable === false
          ? (report.fteNote ?? "Thiếu dữ liệu push GitLab.")
          : pushes[0]
            ? `có push nhánh ${pushes[0].branch} lúc ${clockTime(pushes[0].at)}`
            : `hôm nay chưa có push nhắc ${taskKey}`}
      </p>
    </div>
  );
}

function GitCard(props: { task: TaskItem; git?: TaskGitView; gitlab?: GitLabData; gitlabStatus?: string }) {
  const { task, git, gitlab } = props;
  return (
    <section class="card">
      <div class="card-head">
        <Icon name="branch" size={16} />
        <h3 class="card-title">Git theo mã Jira</h3>
      </div>
      <div class="card-pad">
        {!gitlab || !git ? (
          <p class="small muted">{props.gitlabStatus === "unconfigured" ? "Kết nối GitLab để xem nhánh và MR theo mã Jira." : "Đang chờ dữ liệu GitLab…"}</p>
        ) : (
          <dl class="kv git-kv">
            {gitlab.linkScope === "none" && (
              <dd class="span small muted">Chưa cấu hình GitLab group hay project nên chỉ thấy nhánh bạn đã push.</dd>
            )}
            {gitlab.linkError && <dd class="span small error-fg">{gitlab.linkError.message}</dd>}
            {task.level !== "epic" && (
              <>
                <dt>Nhánh</dt>
                <dd class="stack-8">
                  {git.branches.length === 0 ? (
                    <span class="small muted">Chưa thấy nhánh nào có mã {task.key} (60 ngày gần đây).</span>
                  ) : (
                    git.branches.slice(0, 3).map((b) => (
                      <div key={`${b.project}:${b.name}`}>
                        <code class="mono">{b.name}</code>
                        <div class="small muted">
                          bạn push {clockTime(b.lastPushAt)}
                          {b.commits ? ` · ${b.commits} commit` : ""}
                          {b.project ? ` · repo ${b.project}` : ""}
                        </div>
                      </div>
                    ))
                  )}
                </dd>
                <dt>Merge Request</dt>
                <dd class="stack-8">
                  {git.mrs.length === 0 ? (
                    <span class="small muted">Chưa có MR nào nhắc {task.key}.</span>
                  ) : (
                    git.mrs.slice(0, 4).map(({ mr, mine }) => (
                      <div key={`${mr.projectId}:${mr.iid}`} class="row wrap">
                        <button class="link-btn mono" onClick={() => openExternal(mr.url)} title={mr.title}>
                          !{mr.iid}
                        </button>
                        <Icon name="arrowRight" size={12} class="muted" />
                        <code class="mono">{mr.targetBranch}</code>
                        {mr.state === "merged" ? (
                          <span class="pill ok">Đã merge</span>
                        ) : mr.state === "opened" ? (
                          <>
                            {mine?.pipeline && <PipelineBadge pipeline={mine.pipeline} />}
                            <span class={`pill ${mr.hasConflicts ? "warn" : ""}`}>{mr.hasConflicts ? "Có conflict" : "Không conflict"}</span>
                          </>
                        ) : (
                          <span class="pill">Đã đóng</span>
                        )}
                      </div>
                    ))
                  )}
                  {git.linearb && <LinearbCallout count={git.linearb.count} mr={git.linearb.mr} />}
                </dd>
              </>
            )}
            {git.epic && <EpicRows epicKey={git.epic.key} flow={git.epic.flow} />}
          </dl>
        )}
      </div>
    </section>
  );
}

function LinearbCallout({ count, mr }: { count: number; mr: MergeRequestItem }) {
  return (
    <div class="callout">
      <Icon name="bot" size={20} class="purple-fg" />
      <div class="grow min0">
        <div class="strong">{count} comment LinearB chưa resolve</div>
        <div class="small muted ellipsis">
          !{mr.iid} · {mr.title}
        </div>
      </div>
      <button
        class="btn purple"
        onClick={() => {
          navigate("review");
          focusItem("mr", `${mr.projectId}:${mr.iid}`);
        }}
      >
        Xem &amp; AI sửa
      </button>
    </div>
  );
}

function EpicRows({ epicKey, flow }: { epicKey: string; flow: EpicFlow }) {
  const pill = flowPill(flow);
  return (
    <>
      <dt>Epic {epicKey}</dt>
      <dd class="stack-8">
        {flow.crBranch ? (
          <div class="row wrap">
            <code class="mono">{flow.crBranch}</code>
            <Icon name="arrowRight" size={12} class="muted" />
            <code class="mono">{flow.target ?? "develop"}</code>
            <span class={`pill ${TONE_PILL[pill.tone]}`}>{pill.text}</span>
            {flow.mr && <IconButton icon="external" label={`Mở MR !${flow.mr.iid}`} onClick={() => openExternal(flow.mr!.url)} />}
          </div>
        ) : (
          <span class="small muted">Chưa thấy nhánh cr/… có mã {epicKey}.</span>
        )}
        {flow.resolveMr && (
          <div class="row wrap">
            <code class="mono">{flow.resolveMr.sourceBranch}</code>
            <span class="small muted">
              nhánh resolve conflict · MR !{flow.resolveMr.iid} {flow.resolveMr.state === "merged" ? "đã merge" : "đang mở"}
            </span>
          </div>
        )}
        {flow.childMrs.length > 0 && (
          <span class="small muted">
            {flow.childMrs.length} MR vào {flow.crBranch} ({flow.childMrs.filter((m) => m.state === "merged").length} đã merge)
          </span>
        )}
      </dd>
    </>
  );
}
