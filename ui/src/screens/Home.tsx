// Home: a greeting with what today asks of me, today's numbers, my work, quick actions, what is
// waiting on me, the running agent, this week's hours, recent deploys and my own MRs.
// Every row opens the screen that owns it.

import type { ComponentChildren } from "preact";
import type { BoardState } from "../bindings/BoardState";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { TaskItem } from "../bindings/TaskItem";
import { openExternal, useTick } from "../components/common";
import { focusItem } from "../components/Palette";
import { age, attention, AttentionLogo, notifOpen, openAttention } from "../components/Notifications";
import { Glyph } from "../components/sprite";
import { nextAction } from "../lib/deploy";
import { dueInfo, dueLabel, todayKey } from "../lib/due";
import { formatFte, formatHours, relativeTime, shortDate, weekdayShort } from "../lib/format";
import { STATUS_LABEL } from "../lib/review";
import { dayNumber } from "../lib/sprint";
import { board, navigate, reviewRuns, settings, type Screen } from "../store";

export function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** My given name (the last word of my GitLab name), found on any MR I appear in. */
/** How the greeting names me: my full GitLab name, else my GitLab username (account). */
export function myDisplayName(b: BoardState | null): string | undefined {
  const lists = b?.mr.data;
  if (!lists) return undefined;
  for (const m of [...lists.review, ...lists.assigned, ...lists.created]) {
    const me = [m.author, ...m.reviewers].find((u) => u?.username === lists.me);
    if (me?.name?.trim()) return me.name.trim().replace(/\s+/g, " ");
  }
  return lists.me || undefined;
}

const RANK = { overdue: 0, today: 1 } as const;

/** Open tasks of mine that need attention today: overdue, due today, then in progress. */
export function todayTasks(b: BoardState | null, today: string): TaskItem[] {
  const data = b?.jira.data;
  if (!data) return [];
  const rank = (t: TaskItem) => {
    const due = dueInfo(t, today);
    if (due && due.state in RANK) return RANK[due.state as keyof typeof RANK];
    return t.statusCategory === "inprogress" ? 2 : 3;
  };
  return data.mine
    .map((k) => data.issues[k])
    .filter((t): t is TaskItem => !!t && t.statusCategory !== "done" && rank(t) < 3)
    .sort((a, b) => rank(a) - rank(b));
}

const Arrow = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
const SmallArrow = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
const Chevron = () => (
  <span class="go">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  </span>
);

function More({ to, label = "View all" }: { to: Screen; label?: string }) {
  return (
    <button class="more" onClick={() => navigate(to)}>
      {label} <SmallArrow />
    </button>
  );
}

function openTask(key: string) {
  navigate("tasks");
  focusItem("task", key);
}
function openMr(m: MergeRequestItem) {
  navigate("mr");
  focusItem("mr", `${m.projectId}:${m.iid}`);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Home() {
  useTick(60_000);
  const b = board.value;
  const now = new Date();
  const today = todayKey(now);
  const name = myDisplayName(b);
  const report = b?.sprint.data ?? undefined;

  const tasks = todayTasks(b, today);
  const due = tasks.filter((t) => dueInfo(t, today));
  const overdue = tasks.filter((t) => dueInfo(t, today)?.state === "overdue");
  const reviews = b?.mr.data?.review.filter((m) => !m.approvedByMe) ?? [];
  const oldestReview = [...reviews].sort((x, y) => x.updatedAt.localeCompare(y.updatedAt))[0];
  const waiting = attention.value;
  const manual = (b?.deploy.data?.components ?? []).flatMap((c) => {
    const next = nextAction(c.stages);
    return next ? [{ c, next }] : [];
  });
  const hours = report?.totals.todayHours;
  const perDay = report?.hoursPerDay ?? 8;
  const todayFte = report?.days.find((d) => d.isToday)?.fte ?? null;

  const facts: ComponentChildren[] = [];
  if (b?.jira.data) facts.push(<b key="t">{plural(due.length, "task")} due</b>);
  if (b?.mr.data) facts.push(facts.length ? ", " : "", <b key="m">{plural(reviews.length, "MR")}</b>, " waiting for your review");
  const playable = manual.filter((x) => x.next.job.action === "play");
  if (b?.deploy.data) facts.push(" and ", <b key="d">{plural(playable.length, "deploy")}</b>, " waiting for you");

  const weekday = ((now.getDay() + 6) % 7) + 1;
  const sprintLine = report ? `${report.sprint.name}, day ${dayNumber(report)} of ${report.totals.totalWorkDays}` : undefined;

  return (
    <div class="scroll screen">
      <div class="grid-top">
        <div class="card hero enter">
          <div class="hero-copy">
            <h1>{name ? `${greeting(now.getHours())}, ${name}` : greeting(now.getHours())}</h1>
            <p>
              Welcome back.{" "}
              {facts.length ? (
                <>
                  Today you have {facts.map((f, i) => (typeof f === "string" ? f : <span key={i}>{f}</span>))}
                </>
              ) : (
                "Loading your day…"
              )}
            </p>
            <div class="hero-actions">
              {overdue[0] ? (
                <button class="btn" onClick={() => openTask(overdue[0].key)}>
                  Open overdue task <Arrow />
                </button>
              ) : (
                <button class="btn" onClick={() => navigate("tasks")}>
                  Open my tasks <Arrow />
                </button>
              )}
              <button class="btn ghost" onClick={() => (reviews[0] ? openMr(reviews[0]) : navigate("mr"))}>
                Review MR
              </button>
            </div>
          </div>
          <HeroArt dow={now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()} day={String(now.getDate()).padStart(2, "0")} />
        </div>

        <div class="card enter">
          <div class="card-h">
            <h2>Today</h2>
            <span class="time" style={{ marginLeft: "auto" }}>
              {weekdayShort(weekday)} {shortDate(today)}
              {sprintLine ? ` · ${sprintLine}` : ""}
            </span>
          </div>
          <div class="stats">
            <button class="stat" onClick={() => navigate("tasks")}>
              <span class="si" style={{ background: "var(--red-soft)" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e5372b" stroke-width="2.2" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </span>
              <strong>{b?.jira.data ? due.length : "—"}</strong>
              <span>Tasks due</span>
              <em style={{ color: overdue.length ? "#b42318" : "#027a48" }}>{overdue.length ? `${overdue.length} overdue` : "nothing overdue"}</em>
            </button>
            <button class="stat" onClick={() => navigate("sprint")}>
              <span class="si" style={{ background: "var(--blue-soft)" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1f6bff" stroke-width="2.2" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5h4" />
                </svg>
              </span>
              <strong>
                {hours === undefined ? "—" : formatHours(hours)} <small>/ {formatHours(perDay)}</small>
              </strong>
              <span>Logged today</span>
              <div class="meter">
                <i style={{ width: `${Math.min(100, ((hours ?? 0) / perDay) * 100)}%` }} />
              </div>
            </button>
            <button class="stat" onClick={() => navigate("mr")}>
              <span class="si" style={{ background: "var(--orange-soft)" }}>
                <Glyph name="lab" size={18} />
              </span>
              <strong>{b?.mr.data ? reviews.length : "—"}</strong>
              <span>MRs to review</span>
              <em style={{ color: "#b54708" }}>{oldestReview ? `oldest ${relativeTime(oldestReview.updatedAt).replace(" ago", "")}` : "none waiting"}</em>
            </button>
            <button class="stat" onClick={() => navigate("sprint")}>
              <span class="si" style={{ background: "var(--green-soft)" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#12b76a" stroke-width="2.4" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              <strong>{formatFte(report?.totals.fteToDate)}</strong>
              <span>FTE sprint</span>
              <em style={{ color: "#027a48" }}>today {formatFte(todayFte)}</em>
            </button>
          </div>
        </div>
      </div>

      <div class="grid-mid">
        <div class="card enter">
          <div class="card-h">
            <Glyph name="jira" size={20} />
            <h2>Today's work</h2>
            <More to="tasks" />
          </div>
          {tasks.length ? (
            tasks.slice(0, 4).map((t) => {
              const d = dueInfo(t, today);
              const tone = d?.state === "overdue" ? "red" : d ? "amber" : "blue";
              return (
                <button key={t.key} class="row" onClick={() => openTask(t.key)}>
                  <span class="logo" style={{ background: `var(--${tone === "amber" ? "amber" : tone}-soft)` }}>
                    <Glyph name="jira" size={20} />
                  </span>
                  <div class="txt">
                    <b>{t.title}</b>
                    <small>
                      <span class="code">{t.key}</span> · {t.status}
                      {t.originalEstimateSeconds ? ` · ${formatHours((t.timeSpentSeconds ?? 0) / 3600)} / ${formatHours(t.originalEstimateSeconds / 3600)}` : ""}
                    </small>
                  </div>
                  <span class={`pill ${tone}`}>{d && t.dueDate ? dueLabel(d, t.dueDate) : t.status}</span>
                  <Chevron />
                </button>
              );
            })
          ) : (
            <p class="muted">{b?.jira.data ? "Nothing due or in progress today" : "Loading tasks…"}</p>
          )}
        </div>

        <div class="card enter">
          <div class="card-h">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#f79009" aria-hidden="true">
              <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
            </svg>
            <h2>Quick actions</h2>
          </div>
          <div class="actions">
            <button
              class="act"
              onClick={() => {
                const url = settings.value?.config.jira.baseUrl;
                if (url) void openExternal(url);
                else navigate("tasks");
              }}
            >
              <Glyph name="jira" size={26} />
              Open Jira
            </button>
            <button class="act" onClick={() => (tasks[0] ? openTask(tasks[0].key) : navigate("tasks"))}>
              <Glyph name="branch" size={26} />
              Open in IDE
            </button>
            <button class="act" onClick={() => navigate("deploy")}>
              <Glyph name="rocket" size={26} />
              Create deploy tag
            </button>
            <button class="act" onClick={() => navigate("mr")}>
              <Glyph name="lab" size={26} />
              Review MR
            </button>
            <button class="act" onClick={() => navigate("review")}>
              <Glyph name="bot" size={26} />
              Fix LinearB with AI
            </button>
            <button class="act" onClick={() => navigate("sprint")}>
              <Glyph name="chart" size={26} />
              Sprint &amp; FTE
            </button>
          </div>
        </div>

        <div class="col">
          <div class="card enter">
            <div class="card-h">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="#1f6bff" aria-hidden="true">
                <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10 21h4" stroke="#1f6bff" stroke-width="2" stroke-linecap="round" />
              </svg>
              <h2>Waiting on you</h2>
              {waiting.length > 3 && (
                <button class="more" onClick={() => (notifOpen.value = true)}>
                  View all <SmallArrow />
                </button>
              )}
            </div>
            {waiting.length ? (
              waiting.slice(0, 3).map((x) => (
                <button key={x.id} class="row" onClick={() => openAttention(x)}>
                  <AttentionLogo kind={x.kind} cls="logo" />
                  <div class="txt">
                    <b>{x.title}</b>
                    <small>{x.sub}</small>
                  </div>
                  <span class="time">{age(x.at)}</span>
                </button>
              ))
            ) : (
              <p class="muted">Nothing is waiting on you</p>
            )}
          </div>
          <AgentCard />
        </div>

        <ThisWeek />
        <RecentDeploys list={b?.deploy.data?.components ?? []} />
        <MyMrs list={b?.mr.data?.created ?? []} />
      </div>
    </div>
  );
}

function HeroArt({ dow, day }: { dow: string; day: string }) {
  return (
    <svg class="hero-art" viewBox="0 0 220 220" aria-hidden="true">
      <defs>
        <linearGradient id="hCal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#5b8cff" />
          <stop offset="1" stop-color="#1f5bf0" />
        </linearGradient>
        <linearGradient id="hOk" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#5fe3a1" />
          <stop offset="1" stop-color="#0e9f6e" />
        </linearGradient>
        <linearGradient id="hClock" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffb35c" />
          <stop offset="1" stop-color="#f2640c" />
        </linearGradient>
        <linearGradient id="hBack" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#ffffff" stop-opacity=".9" />
          <stop offset="1" stop-color="#dfe8ff" stop-opacity=".7" />
        </linearGradient>
      </defs>
      <rect x="64" y="34" width="132" height="146" rx="26" fill="url(#hBack)" transform="rotate(9 130 107)" />
      <rect x="44" y="40" width="132" height="146" rx="26" fill="#fff" />
      <path d="M44 66a26 26 0 0 1 26-26h80a26 26 0 0 1 26 26v16H44z" fill="url(#hCal)" />
      <rect x="80" y="28" width="10" height="24" rx="5" fill="#c9d6ef" />
      <rect x="130" y="28" width="10" height="24" rx="5" fill="#c9d6ef" />
      <text x="110" y="70" text-anchor="middle" fill="#fff" font-family="Inter, sans-serif" font-size="14" font-weight="600" letter-spacing="1.5">
        {dow}
      </text>
      <text x="110" y="150" text-anchor="middle" fill="#101828" font-family="Inter, sans-serif" font-size="58" font-weight="700" letter-spacing="-2">
        {day}
      </text>
      <rect x="66" y="164" width="88" height="6" rx="3" fill="#e7ecf5" />
      <rect x="66" y="164" width="60" height="6" rx="3" fill="#5b8cff" />
      <rect x="12" y="112" width="50" height="50" rx="15" fill="url(#hClock)" />
      <circle cx="37" cy="137" r="13" fill="none" stroke="#fff" stroke-width="3" />
      <path d="M37 130v7l5 3" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" />
      <circle cx="176" cy="178" r="24" fill="url(#hOk)" />
      <path d="M165 178.5l7.5 7.5 14-15" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

/** The newest agent run that is still going (or waiting for me), with its last log lines. */
function AgentCard() {
  const run = [...reviewRuns.value].filter((r) => !["done", "cancelled", "failed"].includes(r.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!run) {
    const waiting = board.value?.linearb.data?.items.reduce((n, i) => n + i.threads.length, 0) ?? 0;
    return (
      <div class="card agent enter" role="button" tabIndex={0} onClick={() => navigate("review")} style={{ cursor: "pointer" }}>
        <div class="card-h">
          <Glyph name="bot" size={20} />
          <h2>AI agent</h2>
          <span class="time" style={{ marginLeft: "auto" }}>
            idle
          </span>
        </div>
        <p style={{ margin: 0, color: "var(--muted)", fontSize: "13px" }}>
          {waiting ? `${plural(waiting, "LinearB comment")} to fix on your MRs` : "No LinearB comments to fix"}
        </p>
        <div class="steps">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div class="log">
          <span>›</span> Pick comments in Review LinearB and let Claude Code or Kiro fix them
        </div>
      </div>
    );
  }
  const agent = run.agent === "claude" ? "Claude Code" : "Kiro";
  const steps = ["preparing", "coding", "awaiting_approval", "pushing"];
  const at = Math.max(0, steps.indexOf(run.status === "paused" ? "coding" : run.status));
  const lines = run.log.slice(-2);
  return (
    <div class="card agent enter" role="button" tabIndex={0} onClick={() => navigate("review")} style={{ cursor: "pointer" }}>
      <div class="card-h">
        <Glyph name="bot" size={20} />
        <h2>{run.status === "awaiting_approval" ? `${agent} is done` : `${agent} is fixing`}</h2>
        <span class="time" style={{ marginLeft: "auto" }}>
          {run.mrReference ?? `!${run.mrIid}`} · {at + 1}/4
        </span>
      </div>
      <p style={{ margin: 0, color: "var(--muted)", fontSize: "13px" }}>
        {plural(run.discussionIds.length, "LinearB comment")}
        {run.jiraKey ? ` on ${run.jiraKey}` : ""} · {STATUS_LABEL[run.status]}
      </p>
      <div class="steps">
        {steps.map((s, i) => (
          <i key={s} class={i < at ? "done" : i === at ? "now" : ""} />
        ))}
      </div>
      {lines.length > 0 && (
        <div class="log">
          {lines.map((l, i) => (
            <div key={i}>
              <span>{i === lines.length - 1 ? "›" : "✓"}</span> {l.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Hours per work day of the current week, from the sprint report. */
function ThisWeek() {
  const report = board.value?.sprint.data;
  if (!report) return null;
  const todayIdx = report.days.findIndex((d) => d.isToday);
  const anchor = todayIdx >= 0 ? report.days[todayIdx] : report.days.filter((d) => !d.isFuture).pop();
  if (!anchor) return null;
  const monday = new Date(`${anchor.date}T00:00:00`);
  monday.setDate(monday.getDate() - (anchor.weekday - 1));
  const mondayKey = todayKey(monday);
  const week = report.days.filter((d) => d.date >= mondayKey && d.weekday >= 1 && d.weekday <= 7 && d.isWorkDay).slice(0, 7);
  const max = Math.max(report.hoursPerDay, ...week.map((d) => d.hours));
  const logged = week.reduce((n, d) => n + d.hours, 0);
  const expected = week.length * report.hoursPerDay;
  const day = dayNumber(report);
  return (
    <div class="card enter wkc">
      <div class="card-h">
        <Glyph name="chart" size={20} />
        <h2>This week</h2>
        <More to="sprint" label="Sprint & FTE" />
      </div>
      <div class="wk">
        <div class="wk-bars" style={{ gridTemplateColumns: `repeat(${Math.max(week.length, 1)}, minmax(0, 1fr))` }}>
          {week.map((d) => (
            <div key={d.date} class={`wb ${d.isToday ? "today" : !d.isFuture && d.hours < report.hoursPerDay ? "low" : ""}`}>
              <span class="v">{d.isFuture ? "" : formatHours(d.hours)}</span>
              <i style={{ height: `${d.isFuture ? 2 : Math.max(2, (d.hours / max) * 100)}%`, opacity: d.isFuture ? 0.35 : 1 }} />
              <b>{d.isToday ? "Today" : weekdayShort(d.weekday)}</b>
            </div>
          ))}
          <span class="wk-line" style={{ top: `${20 + (1 - report.hoursPerDay / max) * 124}px` }} aria-hidden="true" />
        </div>
        <div class="wk-side">
          <div>
            <strong>{formatHours(logged)}</strong>
            <small>logged of {formatHours(expected)}</small>
          </div>
          <div>
            <strong>{formatFte(report.totals.fteToDate)}</strong>
            <small>sprint FTE</small>
          </div>
          <div>
            <strong>
              {day} / {report.totals.totalWorkDays}
            </strong>
            <small>sprint days</small>
            <span class="meter">
              <i style={{ width: `${(day / Math.max(1, report.totals.totalWorkDays)) * 100}%` }} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The environment a tag reached: the last stage that passed. */
const isEnv = (name: string) => /dev|uat|stag|prod/i.test(name);

/** The environment the latest tag is going to (a failed or running stage) or last reached; build and test stages don't count. */
export function reached(c: DeployComponent): { env: string; failed: boolean; running: boolean } {
  const stages = (c.stages ?? []).filter((s) => isEnv(s.name));
  const failed = stages.find((s) => s.status === "failed");
  const running = stages.find((s) => s.status === "running" || s.status === "pending");
  const last = [...stages].reverse().find((s) => s.status === "success");
  return { env: envClass((failed ?? running ?? last ?? stages[0])?.name ?? "dev"), failed: !!failed, running: !failed && !!running };
}

function envClass(env: string): string {
  const e = env.toLowerCase();
  return e.includes("prod") ? "prod" : e.includes("uat") || e.includes("stag") ? "uat" : "dev";
}

function RecentDeploys({ list }: { list: DeployComponent[] }) {
  const recent = list
    .filter((c) => c.latestTag && c.latestAt)
    .sort((a, b) => (b.latestAt ?? "").localeCompare(a.latestAt ?? ""))
    .slice(0, 3);
  if (!recent.length) return null;
  return (
    <div class="card enter depc">
      <div class="card-h">
        <Glyph name="rocket" size={20} />
        <h2>Recent deploys</h2>
        <More to="deploy" label="Deploy" />
      </div>
      {recent.map((c) => {
        const r = reached(c);
        return (
          <button
            key={c.name}
            class="row"
            onClick={() => {
              navigate("deploy");
              focusItem("deploy", c.name);
            }}
          >
            <span class={`env ${r.env}`}>{r.env}</span>
            <div class="txt">
              <b class="code">{c.latestTag}</b>
              <small>{c.name}, {relativeTime(c.latestAt)}</small>
            </div>
            {r.failed ? <span class="pill red">Failed</span> : r.running ? <span class="pill blue">Running</span> : <span class="time">ok</span>}
          </button>
        );
      })}
    </div>
  );
}

function mrState(m: MergeRequestItem): { text: string; tone: string } {
  if (m.pipeline?.status === "failed") return { text: "Pipeline failed", tone: "red" };
  if (m.pipeline?.status === "running" || m.pipeline?.status === "pending") return { text: "Running", tone: "blue" };
  if (m.approvals.left === 0 && m.approvals.required) return { text: "Approved", tone: "green" };
  if (m.draft) return { text: "Draft", tone: "grey" };
  return { text: "In review", tone: "amber" };
}

function MyMrs({ list }: { list: MergeRequestItem[] }) {
  if (!list.length) return null;
  return (
    <div class="card enter mrc">
      <div class="card-h">
        <Glyph name="lab" size={20} />
        <h2>My merge requests</h2>
        <More to="mr" />
      </div>
      {list.slice(0, 3).map((m) => {
        const st = mrState(m);
        const sub = [
          m.approvals.required ? `${m.approvals.approvedBy.length} of ${m.approvals.required} approvals` : "",
          m.linearbOpen ? `${m.linearbOpen} LinearB comments` : "",
          m.unresolvedThreads && !m.linearbOpen ? `${m.unresolvedThreads} unresolved threads` : "",
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <button key={m.id} class="row" onClick={() => openMr(m)}>
            <span class="logo" style={{ background: `var(--${st.tone === "grey" ? "blue" : st.tone}-soft)` }}>
              <Glyph name="lab" size={18} />
            </span>
            <div class="txt">
              <b>
                !{m.iid} {m.title}
              </b>
              <small>{sub || m.targetBranch}</small>
            </div>
            <span class={`pill ${st.tone}`}>{st.text}</span>
          </button>
        );
      })}
    </div>
  );
}
