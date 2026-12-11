// Releases: the Jira versions of the project by month. Pick one to see its issues grouped by status,
// and where their code is (the CR of the same epic key on GitLab), with "mine" to keep only my CRs.

import { Fragment } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { CrItem } from "../bindings/CrItem";
import type { ReleaseIssue } from "../bindings/ReleaseIssue";
import type { ReleaseIssues } from "../bindings/ReleaseIssues";
import type { ReleaseList } from "../bindings/ReleaseList";
import type { ReleaseVersion } from "../bindings/ReleaseVersion";
import type { UiError } from "../bindings/UiError";
import { EmptyBox, ErrorBox, Skeleton, openExternal, usePersistentState } from "../components/common";
import { Icon } from "../components/icons";
import { Page, Segmented } from "../components/layout";
import { myEpicKeys, isMine as isMyCr } from "../lib/cr";
import { scrollToElement } from "../lib/smoothScroll";
import {
  TODO,
  codeOf,
  beyondHistory,
  daysUntil,
  defaultVersion,
  dmy,
  filterVersions,
  groupIssues,
  groupLabel,
  groupTone,
  isMineIssue,
  isMismatch,
  isNotDone,
  mineReasons,
  type CodeInfo,
  type VersionFilter,
} from "../lib/release";
import { only } from "../lib/access";
import { board, setup, toast } from "../store";

type Load<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; error: UiError };
type Who = "all" | "mine";
/** Issues of this many releases load in the background, for the progress in the list. */
const PRELOAD = 6;

export function Releases() {
  const [project, setProject] = usePersistentState<string>("rel.project", "");
  const [list, setList] = useState<Load<ReleaseList>>({ status: "loading" });
  const [issues, setIssues] = useState<Record<string, Load<ReleaseIssues>>>({});
  const [who, setWho] = usePersistentState<Who>("rel.who", "all");
  const loading = useRef(new Set<string>());

  const loadList = (p: string) => {
    setList({ status: "loading" });
    setIssues({});
    loading.current.clear();
    api
      .jiraReleases(p || null)
      .then((d) => {
        setList({ status: "ok", data: d });
        if (d.project !== p) setProject(d.project);
      })
      .catch((e) => setList({ status: "error", error: asUiError(e) }));
  };
  const loadIssues = (p: string, id: string, force = false) => {
    if (!force && loading.current.has(id)) return;
    loading.current.add(id);
    setIssues((m) => ({ ...m, [id]: m[id]?.status === "ok" && !force ? m[id] : { status: "loading" } }));
    api
      .jiraReleaseIssues(p, id)
      .then((d) => setIssues((m) => ({ ...m, [id]: { status: "ok", data: d } })))
      .catch((e) => setIssues((m) => ({ ...m, [id]: { status: "error", error: asUiError(e) } })));
  };
  useEffect(() => loadList(project), []);

  const data = list.status === "ok" ? list.data : undefined;
  const reload = () => {
    if (!data) return loadList(project);
    loading.current.clear();
    setIssues({});
    api
      .jiraReleases(data.project)
      .then((d) => {
        setList({ status: "ok", data: d });
        toast(`Reloaded ${d.versions.length} releases`, "ok", 2000);
      })
      .catch((e) => toast(asUiError(e).message, "error"));
  };

  const git = only(setup.value) !== "jira";
  return (
    <Page
      title="Releases"
      pane
      sub={
        data ? (
          <>
            Jira versions of <b class="mono">{data.project}</b> by month. Pick one to see its issues{git ? " and where their code is" : ""}.
          </>
        ) : git ? (
          "Jira versions by month: their issues, status and code"
        ) : (
          "Jira versions by month: their issues and status"
        )
      }
      right={
        <>
          <Segmented<Who>
            label="Whose CRs"
            value={who}
            onChange={setWho}
            options={[
              { id: "all", label: "All" },
              { id: "mine", label: git ? "My CRs" : "Mine" },
            ]}
          />
          {data && data.projects.length > 1 && (
            <select class="select" aria-label="Project" value={data.project} onChange={(e) => loadList(e.currentTarget.value)}>
              {data.projects.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}
          {data && (
            <button class="btn ghost sm" onClick={() => openExternal(data.url)}>
              <Icon name="external" size={14} /> Open in Jira
            </button>
          )}
          <button class="btn ghost sm" onClick={reload}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
        </>
      }
    >
      {list.status === "loading" && <Skeleton label="Loading releases" />}
      {list.status === "error" && <ErrorBox error={list.error} onRetry={() => loadList(project)} tokenTab="jira" />}
      {data && <Body data={data} issues={issues} who={who} setWho={setWho} loadIssues={(id, force) => loadIssues(data.project, id, force)} />}
    </Page>
  );
}

interface Ctx {
  /** GitLab is set up: where each issue's code is shows. Jira only (BA/BU): Jira data alone. */
  git: boolean;
  crs: Map<string, CrItem> | undefined;
  crError: boolean;
  myCr: (c: CrItem) => boolean;
  gitlabMe: string | undefined;
  epics: Set<string>;
  /** How far back the CR data reaches. */
  days: number;
  /** Where each issue's code is, for one release. */
  code: (v: ReleaseVersion) => (i: ReleaseIssue) => CodeInfo;
}

function useCtx(): Ctx {
  const b = board.value;
  const git = only(setup.value) !== "jira";
  const crData = git ? (b?.cr.data ?? undefined) : undefined;
  const crs = useMemo(() => (crData ? new Map(crData.items.map((c) => [c.key, c])) : undefined), [crData]);
  const gitlabMe = b?.mr.data?.me;
  const jira = b?.jira.data ?? undefined;
  const epics = useMemo(() => myEpicKeys(jira), [jira]);
  const days = crData?.historyDays ?? 90;
  const code = (v: ReleaseVersion) => {
    const old = beyondHistory(v, new Date(), days);
    return (i: ReleaseIssue) => codeOf(i, crs, old);
  };
  return { git, crs, crError: git && (b?.cr.status === "error" || b?.cr.status === "unconfigured"), myCr: (c) => isMyCr(c, gitlabMe, epics), gitlabMe, epics, days, code };
}

function Body(props: { data: ReleaseList; issues: Record<string, Load<ReleaseIssues>>; who: Who; setWho: (w: Who) => void; loadIssues: (id: string, force?: boolean) => void }) {
  const { data, issues, who } = props;
  const today = useMemo(() => new Date(), []);
  const ctx = useCtx();
  const [filter, setFilter] = usePersistentState<VersionFilter>("rel.filter", "open");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = usePersistentState<string>(`rel.sel.${data.project}`, "");
  const shown = filterVersions(data.versions, filter, query);
  const sel = data.versions.find((v) => v.id === picked) ?? defaultVersion(data.versions, today);

  // The selected release, then the first few in the list, for their progress bars.
  useEffect(() => {
    if (sel) props.loadIssues(sel.id);
    shown.slice(0, PRELOAD).forEach((v) => props.loadIssues(v.id));
  }, [sel?.id, filter, data]);

  const pool = (v: ReleaseVersion): ReleaseIssue[] | undefined => {
    const l = issues[v.id];
    if (l?.status !== "ok") return undefined;
    const code = ctx.code(v);
    return who === "mine" ? l.data.issues.filter((i) => isMineIssue(i, data.me, code(i), ctx.myCr)) : l.data.issues;
  };
  const counts = { open: data.versions.filter((v) => !v.released).length, released: data.versions.filter((v) => v.released).length, all: data.versions.length };

  if (!data.versions.length)
    return (
      <div class="card">
        <EmptyBox icon="tag" title={`${data.project} has no releases yet`}>
          <span class="time">Create versions on the project's Releases page in Jira; they show up here by month.</span>
          <button class="btn ghost sm" onClick={() => openExternal(data.url)}>
            Open Releases in Jira
          </button>
        </EmptyBox>
      </div>
    );

  return (
    <div class="split rel-split">
      <div class="card rel-list">
        <div class="rel-tools">
          <div class="seg" role="radiogroup" aria-label="Release state">
            {(
              [
                ["open", "Not released", counts.open],
                ["released", "Released", counts.released],
                ["all", "All", counts.all],
              ] as [VersionFilter, string, number][]
            ).map(([id, label, n]) => (
              <button key={id} role="radio" aria-checked={filter === id} class={filter === id ? "on" : ""} onClick={() => setFilter(id)}>
                {label}
                <span class="c">{n}</span>
              </button>
            ))}
          </div>
          <label class="search">
            <Icon name="search" size={14} />
            <input placeholder="Search releases" aria-label="Search releases" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          </label>
        </div>
        {shown.length === 0 && (
          <div class="empty-box">
            <b>No release matches</b>
            <span>Try another filter or word.</span>
          </div>
        )}
        <VersionList versions={shown} sel={sel?.id} today={today} pool={pool} who={who} onPick={setPicked} />
      </div>
      <div class="rel-detail">
        {sel ? (
          <Detail key={sel.id} v={sel} data={data} load={issues[sel.id]} today={today} who={who} setWho={props.setWho} ctx={ctx} onRetry={() => props.loadIssues(sel.id, true)} />
        ) : (
          <div class="card">
            <EmptyBox icon="tag" title="Pick a release" />
          </div>
        )}
      </div>
    </div>
  );
}

function badges(v: ReleaseVersion, today: Date) {
  if (v.released) return <span class="pill green">Released</span>;
  const late = v.releaseDate ? -daysUntil(v.releaseDate, today) : 0;
  return (
    <>
      {v.overdue && <span class="pill red">{late > 0 ? `Overdue ${late} ${late === 1 ? "day" : "days"}` : "Overdue"}</span>}
      <span class="pill amber">Not released</span>
    </>
  );
}

function VersionList(props: { versions: ReleaseVersion[]; sel?: string; today: Date; pool: (v: ReleaseVersion) => ReleaseIssue[] | undefined; who: Who; onPick: (id: string) => void }) {
  let todayShown = false;
  return (
    <>
      {props.versions.map((v) => {
        const past = !!v.releaseDate && daysUntil(v.releaseDate, props.today) < 0;
        const divider = past && !todayShown;
        if (divider) todayShown = true;
        const [y, m] = (v.releaseDate ?? "----").split("-");
        const left = v.releaseDate ? daysUntil(v.releaseDate, props.today) : undefined;
        const list = props.pool(v);
        return (
          <Fragment key={v.id}>
            {divider && <div class="rel-today">Today · {props.today.toLocaleDateString("en-GB")}</div>}
            <button class={`item ${props.sel === v.id ? "sel" : ""}`} onClick={() => props.onPick(v.id)} aria-pressed={props.sel === v.id}>
              <span class={`cal ${v.overdue ? "over" : v.released ? "done" : ""}`}>
                <b>{m}</b>
                <small>{y}</small>
              </span>
              <span class="txt">
                <b>{v.name}</b>
                <small>
                  {v.releaseDate ? `Release ${dmy(v.releaseDate)}` : "No release date"}
                  {!v.released && left !== undefined && left >= 0 ? ` · ${left === 0 ? "today" : `${left} ${left === 1 ? "day" : "days"} left`}` : ""}
                </small>
                <span class="tags">{badges(v, props.today)}</span>
                <Progress v={v} list={list} who={props.who} />
              </span>
            </button>
          </Fragment>
        );
      })}
    </>
  );
}

function Progress({ v, list, who }: { v: ReleaseVersion; list?: ReleaseIssue[]; who: Who }) {
  const ctx = useCtx();
  if (!list) return <span class="rel-prog muted">…</span>;
  if (!list.length) return <span class="rel-prog time">{who === "mine" ? "None of yours" : "No issues yet"}</span>;
  const uat = list.filter((i) => !isNotDone(i)).length;
  const code = ctx.code(v);
  const known = ctx.crs ? list.map(code).filter((c) => c.stage !== "unknown") : [];
  const rel = known.length ? known.filter((c) => c.stage === "released").length : undefined;
  const row = (label: string, k: number, tone: string, n = list.length) => (
    <>
      <span>{label}</span>
      <span class="meter">
        <i class={k === n ? "full" : tone} style={{ width: `${Math.round((k / n) * 100)}%` }} />
      </span>
      <b class={k < n ? "short" : ""}>
        {k}/{n}
      </b>
    </>
  );
  return (
    <span class="rel-prog">
      {row("Jira UAT+", uat, "jira")}
      {rel !== undefined && row("Code in release", rel, "code", known.length)}
    </span>
  );
}

function Detail(props: { v: ReleaseVersion; data: ReleaseList; load?: Load<ReleaseIssues>; today: Date; who: Who; setWho: (w: Who) => void; ctx: Ctx; onRetry: () => void }) {
  const { v, data, load, today, who, ctx } = props;
  const [group, setGroup] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const issuesRef = useRef<HTMLDivElement>(null);
  const all = load?.status === "ok" ? load.data.issues : undefined;
  const rows = useMemo(() => {
    const code = ctx.code(v);
    return (all ?? []).map((i) => ({ i, code: code(i) }));
  }, [all, ctx.crs, v]);
  const mine = (r: { i: ReleaseIssue; code: CodeInfo }) => isMineIssue(r.i, data.me, r.code, ctx.myCr);
  const pool = who === "mine" ? rows.filter(mine) : rows;
  const notDone = pool.filter((r) => isNotDone(r.i));
  const mismatch = pool.filter((r) => isMismatch(r.i, r.code));
  const released = pool.filter((r) => r.code.stage === "released").length;
  const unknown = ctx.crs ? pool.filter((r) => r.code.stage === "unknown").length : 0;
  const known = pool.length - unknown;
  const groups = groupIssues(pool.map((r) => r.i));
  const codeBy = new Map(pool.map((r) => [r.i.key, r.code]));
  const g = group === "mismatch" ? (mismatch.length ? group : null) : group && groups.some((x) => x.id === group) ? group : null;
  const q = query.trim().toLowerCase();
  const late = v.releaseDate ? -daysUntil(v.releaseDate, today) : 0;
  const pick = (id: string | null) => setGroup(g === id ? null : id);

  // The table header sticks right under the filter bar, whose height changes when the chips wrap.
  useEffect(() => {
    const card = issuesRef.current;
    const bar = card?.querySelector<HTMLElement>(".rel-tk-bar");
    if (!card || !bar) return;
    const ro = new ResizeObserver(() => card.style.setProperty("--tkb", `${bar.offsetHeight}px`));
    ro.observe(bar);
    return () => ro.disconnect();
  }, [pool.length > 0]);
  // "Show N" in a banner filters the table and brings it into view.
  const show = (id: string) => {
    setGroup(id);
    requestAnimationFrame(() => issuesRef.current && scrollToElement(issuesRef.current));
  };
  const dateText = v.released
    ? `Released ${dmy(v.releaseDate)}`
    : v.releaseDate
      ? `Release ${dmy(v.releaseDate)}`
      : "No release date";
  const daysText = v.released || !v.releaseDate ? "" : late > 0 ? "" : late === 0 ? "today" : `${-late} ${-late === 1 ? "day" : "days"} left`;

  return (
    <>
      <div class="card rel-sum">
        <div class="rel-head">
          <div class="grow">
            <div class="rel-title">
              <h2 class="detail-title">{v.name}</h2>
              {badges(v, today)}
              {who === "mine" && <span class="pill blue">{ctx.git ? "My CRs" : "Mine"}</span>}
            </div>
            <div class="rel-meta">
              <span>{dateText}</span>
              {daysText && <span>{daysText}</span>}
              {v.startDate && v.startDate !== v.releaseDate && <span>from {dmy(v.startDate)}</span>}
              <span class="code">
                {data.project} · fixVersion {v.id}
              </span>
            </div>
            {v.description && <p class="rel-desc">{v.description}</p>}
          </div>
          <button class="btn ghost sm" onClick={() => openExternal(v.url)}>
            <Icon name="external" size={14} /> Open version
          </button>
        </div>
        {all && v.overdue && notDone.length > 0 && (
          <div class="rel-banner bad">
            <span class="ico">
              <Icon name="warning" size={16} />
            </span>
            <span>
              <b>
                {late > 0 ? `${late} ${late === 1 ? "day" : "days"} ` : ""}overdue
              </b>
              : <b>{notDone.length}</b> {notDone.length === 1 ? "issue has" : "issues have"} not reached UAT yet.
            </span>
            <button class="btn sm red" onClick={() => show(TODO)}>
              Show {notDone.length}
            </button>
          </div>
        )}
        {all && mismatch.length > 0 && (
          <div class="rel-banner warn">
            <span class="ico">
              <Icon name="branch" size={16} />
            </span>
            <span>
              <b>{mismatch.length}</b> {mismatch.length === 1 ? "issue is" : "issues are"} UAT or later on Jira but <b>the code is not merged into a release branch</b>.
            </span>
            <button class="btn sm amber" onClick={() => show("mismatch")}>
              Show {mismatch.length}
            </button>
          </div>
        )}
        {all && v.released && !mismatch.length && (
          <div class="rel-banner ok">
            <span class="ico">
              <Icon name="check" size={16} />
            </span>
            <span>
              Released on <b>{dmy(v.releaseDate)}</b>.{notDone.length ? ` ${notDone.length} unfinished ${notDone.length === 1 ? "issue still has" : "issues still have"} this version.` : ""}
            </span>
          </div>
        )}
        <div class="tiles rel-tiles" style={ctx.git ? undefined : { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <Tile label={who === "mine" ? (ctx.git ? "My CRs" : "Mine") : "Issues"} load={load} value={pool.length} sub={types(pool.map((r) => r.i))} />
          <Tile label="Not done (Jira)" load={load} value={notDone.length} bad sub={pool.length ? (notDone.length ? `${Math.round((notDone.length / pool.length) * 100)}% · before UAT` : "all at UAT or later") : "—"} />
          {ctx.git && (
            <Tile
              label="Code in release"
              load={load}
              value={ctx.crs && known ? `${released}/${known}` : "—"}
              sub={
                !ctx.crs
                  ? ctx.crError
                    ? "GitLab CRs not loaded"
                    : "loading GitLab…"
                  : mismatch.length
                    ? <b class="t-warn">{mismatch.length} behind Jira</b>
                    : unknown
                      ? `${unknown} older than the ${ctx.days}-day CR history`
                      : pool.length
                        ? "matches Jira"
                        : "—"
              }
            />
          )}
        </div>
      </div>

      <div class="card rel-issues" ref={issuesRef}>
        {(!load || load.status === "loading") && <Skeleton rows={6} label="Loading issues" />}
        {load?.status === "error" && <ErrorBox error={load.error} onRetry={props.onRetry} tokenTab="jira" />}
        {all && pool.length === 0 && (
          who === "mine" && all.length ? (
            <EmptyBox icon="user" title="None of your CRs are in this release">
              <span class="time">{ctx.git ? "Yours: the epic is assigned to you, you opened an MR on its cr/ branch, or one of your tasks is under it." : "Yours: assigned to you in Jira."}</span>
              <button class="btn ghost sm" onClick={() => props.setWho("all")}>
                Show all {all.length} issues
              </button>
            </EmptyBox>
          ) : (
            <EmptyBox icon="tag" title="No issues in this release yet">
              <span class="time">Set Fix version = “{v.name}” on issues in Jira to see them here.</span>
              <button class="btn ghost sm" onClick={() => openExternal(v.url)}>
                Open version in Jira
              </button>
            </EmptyBox>
          )
        )}
        {all && pool.length > 0 && (
          <>
            <div class="rel-tk-bar">
              <div class="rel-tk-tools">
                <h2>Issues</h2>
                <span class="pill grey">{pool.length}</span>
                {load?.status === "ok" && load.data.truncated && <span class="pill amber">first 500 only</span>}
                <span class="grow" />
                <label class="search">
                  <Icon name="search" size={14} />
                  <input placeholder={ctx.git ? "Search key, title, status, assignee, branch" : "Search key, title, status, assignee"} aria-label="Search issues" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
                </label>
                {load?.status === "ok" && (
                  <button class="link-btn" onClick={() => openExternal(`${data.url.split("/projects/")[0]}/issues/?jql=${encodeURIComponent(load.data.jql)}`)}>
                    Open JQL in Jira
                  </button>
                )}
              </div>
              <div class="gchips" role="radiogroup" aria-label="Filter issues by group">
                <button role="radio" aria-checked={!g} class={`chip-btn ${!g ? "on" : ""}`} onClick={() => setGroup(null)}>
                  All <span class="c">{pool.length}</span>
                </button>
                {groups.map((x) => (
                  <button
                    key={x.id}
                    role="radio"
                    aria-checked={g === x.id}
                    class={`chip-btn g-${groupTone(x.id)} ${g === x.id ? "on" : ""}`}
                    onClick={() => pick(x.id)}
                    title={x.id === TODO ? "Status category To Do or In Progress" : undefined}
                  >
                    <span class="gdot" />
                    {groupLabel(x.id)} <span class="c">{x.issues.length}</span>
                  </button>
                ))}
                {mismatch.length > 0 && (
                  <button
                    role="radio"
                    aria-checked={g === "mismatch"}
                    class={`chip-btn warn ${g === "mismatch" ? "on" : ""}`}
                    onClick={() => pick("mismatch")}
                    title="UAT or later on Jira, code not merged into a release branch"
                  >
                    <span class="gdot" />
                    Jira ↔ code mismatch <span class="c">{mismatch.length}</span>
                  </button>
                )}
              </div>
              <div class={`dist-bar ${g && g !== "mismatch" ? "has-sel" : ""}`} aria-hidden="true">
                {groups.map((x) => (
                  <i key={x.id} class={`g-${groupTone(x.id)} ${g === x.id ? "on" : ""}`} style={{ flexGrow: x.issues.length }} title={`${groupLabel(x.id)}: ${x.issues.length}`} />
                ))}
              </div>
            </div>
            <table class="t rel-t">
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Jira status</th>
                  {ctx.git && <th>Code (GitLab)</th>}
                  <th>Assignee</th>
                </tr>
              </thead>
              {groups
                .filter((x) => !g || g === "mismatch" || g === x.id)
                .map((x) => {
                  const items = x.issues.filter((i) => {
                    const c = codeBy.get(i.key)!;
                    if (g === "mismatch" && !isMismatch(i, c)) return false;
                    return !q || [i.key, i.summary, i.status, i.assignee?.name ?? "", c.cr?.releaseBranch ?? ""].some((s) => s.toLowerCase().includes(q));
                  });
                  if (!items.length) return null;
                  const shut = closed[x.id];
                  const statuses = x.id === TODO ? [...new Set(items.map((i) => i.status))].join(" · ") : "";
                  const inRel = items.filter((i) => codeBy.get(i.key)!.stage === "released").length;
                  return (
                    <tbody key={x.id} class={`g-${groupTone(x.id)}`}>
                      <tr class={`grp ${shut ? "closed" : ""}`}>
                        <td colSpan={ctx.git ? 4 : 3}>
                          <button onClick={() => setClosed({ ...closed, [x.id]: !shut })} aria-expanded={!shut}>
                            <span class="chev">
                              <Icon name="chevronDown" size={14} />
                            </span>
                            <span class="gdot" />
                            <b>{groupLabel(x.id)}</b>
                            <span class="cnt">{items.length}</span>
                            {statuses && <small>{statuses}</small>}
                            {ctx.crs && (
                              <small class="grow-l">
                                code in release {inRel}/{items.length}
                              </small>
                            )}
                          </button>
                        </td>
                      </tr>
                      {!shut &&
                        items.map((i) => {
                          const c = codeBy.get(i.key)!;
                          const isMe = !!data.me && i.assignee?.id === data.me.id;
                          const reasons = who === "all" ? mineReasons(i, data.me, c, ctx.gitlabMe, ctx.epics) : [];
                          return (
                            <Fragment key={i.key}>
                              <tr class={`tkr ${isMismatch(i, c) ? "lech" : ""}`}>
                                <td class="iss">
                                  <div class="iss-k">
                                    <a
                                      class="key"
                                      href={i.url}
                                      onClick={(e) => {
                                        e.preventDefault();
                                        openExternal(i.url);
                                      }}
                                    >
                                      {i.key}
                                      <Icon name="external" size={11} />
                                    </a>
                                    {i.issueType !== "Epic" && <span class="pill grey type">{i.issueType}</span>}
                                    {reasons.length > 0 && (
                                      <span class="mine-tag" title={reasons.join(" · ")}>
                                        Mine
                                      </span>
                                    )}
                                  </div>
                                  <div class="sum" title={i.summary}>
                                    {i.summary}
                                  </div>
                                </td>
                                <td>
                                  <span class={`st ${i.statusCategory === "todo" ? "new" : i.statusCategory === "inprogress" ? "prog" : ""}`}>{i.status}</span>
                                </td>
                                {ctx.git && (
                                  <td>
                                    <CodeChip issue={i} code={c} open={!!open[i.key]} onToggle={() => setOpen({ ...open, [i.key]: !open[i.key] })} />
                                  </td>
                                )}
                                <td>
                                  {i.assignee ? (
                                    <span class={`who ${isMe ? "me" : ""}`}>
                                      <span class="av" style={{ background: isMe ? "var(--blue)" : hue(i.assignee.name) }}>
                                        {initials(i.assignee.name)}
                                      </span>
                                      <span>{i.assignee.name}</span>
                                    </span>
                                  ) : (
                                    <span class="muted">—</span>
                                  )}
                                </td>
                              </tr>
                              {ctx.git && open[i.key] && <RepoRow issue={i} code={c} />}
                            </Fragment>
                          );
                        })}
                    </tbody>
                  );
                })}
            </table>
            {ctx.git && (
              <div class="rel-legend">
                <span>
                  <i class="c-released" />
                  Merged into release
                </span>
                <span>
                  <i class="c-relopen" />
                  MR into release open
                </span>
                <span>
                  <i class="c-develop" />
                  In develop
                </span>
                <span>
                  <i class="c-building" />
                  Building on cr/
                </span>
                <span>
                  <i class="c-none" />
                  No cr/ branch
                </span>
                <span class="t-warn">
                  <Icon name="warning" size={12} /> Mismatch: UAT+ on Jira, code not in release
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Tile(props: { label: string; load?: Load<ReleaseIssues>; value: number | string; sub: preact.ComponentChildren; bad?: boolean }) {
  const ready = props.load?.status === "ok";
  return (
    <div class="tile">
      <span>{props.label}</span>
      {ready ? <strong class={props.bad && props.value ? "t-bad" : ""}>{props.value}</strong> : props.load?.status === "error" ? <strong>—</strong> : <span class="skel tile-skel" />}
      <small>{ready ? props.sub : props.load?.status === "error" ? "could not load" : "loading…"}</small>
    </div>
  );
}

function types(list: ReleaseIssue[]): string {
  if (!list.length) return "—";
  const m = new Map<string, number>();
  for (const i of list) m.set(i.issueType, (m.get(i.issueType) ?? 0) + 1);
  return [...m].map(([t, n]) => `${n} ${t}`).join(" · ");
}

const short = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};

function CodeChip(props: { issue: ReleaseIssue; code: CodeInfo; open: boolean; onToggle: () => void }) {
  const { code } = props;
  if (code.stage === "unknown") return <span class="time">—</span>;
  const cr = code.cr;
  const repos = cr?.repos ?? [];
  const done = repos.filter((r) => r.stage === code.stage).length;
  const multi = repos.length > 1 ? <span class="rp" title={`${done} of ${repos.length} repos`}> · {done}/{repos.length}</span> : null;
  const target = repos.map((r) => r.release?.targetBranch).find(Boolean);
  const [cls, icon, label] =
    code.stage === "released"
      ? (["c-released", "check", <><span class="br">{cr?.releaseBranch ?? target ?? "release"}</span>{cr?.releasedAt ? ` · ${short(cr.releasedAt)}` : ""}</>] as const)
      : code.stage === "releaseOpen"
        ? (["c-relopen", "merge", <>MR into <span class="br">{target ?? "release"}</span></>] as const)
        : code.stage === "inDevelop"
          ? (["c-develop", "branch", <>In develop · no release MR</>] as const)
          : code.stage === "developOpen"
            ? (["c-develop", "merge", <>MR into develop</>] as const)
            : code.stage === "inProgress"
              ? (["c-building", "branch", <>Building on cr/</>] as const)
              : (["c-none", "search", <>No cr/ branch</>] as const);
  return (
    <>
      <button class={`code-chip ${cls}`} onClick={props.onToggle} aria-expanded={props.open} title="Show each repo">
        <Icon name={icon} size={12} />
        {label}
        {multi}
      </button>
      {isMismatch(props.issue, code) && (
        <span class="lech-ico" title={`Jira says ${props.issue.status}, but the code is not merged into a release branch`}>
          <Icon name="warning" size={14} />
        </span>
      )}
    </>
  );
}

const STAGE_TEXT: Record<string, string> = {
  inProgress: "Building",
  developOpen: "MR into develop open",
  inDevelop: "In develop",
  releaseOpen: "MR into release open",
  released: "Merged into release",
};

function RepoRow({ issue, code }: { issue: ReleaseIssue; code: CodeInfo }) {
  const cr = code.cr;
  return (
    <tr class="repo-row">
      <td colSpan={4}>
        <div class="repos">
          {!cr ? (
            <span>
              No <span class="mono">cr/{issue.key}</span> branch in your GitLab groups within the CR scan window. The code may live on another branch, or be older than the window (Settings › GitLab).
            </span>
          ) : (
            <>
              <div class="rr hd">
                <span>Repo</span>
                <span>Stage</span>
                <span>MR</span>
                <span>Merged</span>
              </div>
              {cr.repos.map((r) => {
                const mr = r.release ?? r.develop;
                return (
                  <div class="rr" key={r.project}>
                    <span class="mono">{r.project}</span>
                    <span>{STAGE_TEXT[r.stage]}</span>
                    <span>
                      {mr ? (
                        <a
                          href={mr.url}
                          onClick={(e) => {
                            e.preventDefault();
                            openExternal(mr.url);
                          }}
                        >
                          {mr.reference.slice(mr.reference.lastIndexOf("!"))}
                        </a>
                      ) : (
                        <span class="mono">{r.crBranch}</span>
                      )}
                      {mr && (
                        <>
                          {" "}
                          → <span class="mono">{mr.targetBranch}</span>
                        </>
                      )}
                    </span>
                    <span class="time">{mr?.mergedAt ? short(mr.mergedAt) : "—"}</span>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
const hue = (n: string) => ["#7a5af8", "#f2640c", "#12b76a", "#1f6bff", "#e5372b", "#c27803", "#0e9384"][[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 7];
