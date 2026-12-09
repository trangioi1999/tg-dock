// CRs: every change request (a Jira epic built on cr/<EPIC> branches) and where it stands: still
// being built, merged into develop, waiting in an MR into release/x.y, or released, with the
// sprint of each step. A CR built in sprint 1 may only be released in sprint 3: this is where
// that shows.

import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { asUiError } from "../api";
import type { CrData } from "../bindings/CrData";
import type { CrItem } from "../bindings/CrItem";
import type { CrMr } from "../bindings/CrMr";
import type { CrStage } from "../bindings/CrStage";
import { EmptyBox, SourceView, goSettings, openExternal, usePersistentState } from "../components/common";
import { Page, Segmented } from "../components/layout";
import { STAGE, STAGE_ORDER, applyCrFilter, filterCounts, isMine, myEpicKeys, releaseSprints, waitingSprints, type CrFilter, type CrOwner } from "../lib/cr";
import { board, refresh, toast } from "../store";

function reload() {
  refresh(["cr"]).catch((e) => toast(asUiError(e).message, "error"));
}

export function Crs() {
  const b = board.value;
  const data = b?.cr.data ?? undefined;
  const counts = data ? filterCounts(data.items) : undefined;
  return (
    <Page
      title="CRs"
      sub={
        counts
          ? `${counts.all} CRs from cr/<EPIC> branches in the last ${data!.historyDays} days · ${counts.released} released, ${counts.all - counts.released} not yet`
          : "Where each change request stands: develop, release, and in which sprint"
      }
      right={
        <button class="btn ghost sm" onClick={reload}>
          Refresh
        </button>
      }
    >
      <SourceView state={b?.cr} title="CRs" tokenTab="gitlab" onRetry={reload}>
        {(d: CrData) => <CrBody data={d} />}
      </SourceView>
    </Page>
  );
}

/** "18/10" from an ISO time, in local time. */
const shortDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const when = (iso: string | undefined, sprint: string | undefined) => (sprint ? sprint : iso ? shortDate(iso) : undefined);

function CrBody({ data }: { data: CrData }) {
  const [filter, setFilter] = usePersistentState<CrFilter>("cr.filter", "all");
  const [query, setQuery] = useState("");
  const [releasedIn, setReleasedIn] = useState("");
  const [owner, setOwner] = usePersistentState<CrOwner>("cr.owner", "all");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const me = board.value?.mr.data?.me;
  const jira = board.value?.jira.data ?? undefined;
  const epics = useMemo(() => myEpicKeys(jira), [jira]);
  const mineList = useMemo(() => data.items.filter((c) => isMine(c, me, epics)), [data.items, me, epics]);
  const pool = owner === "mine" ? mineList : data.items;
  const counts = filterCounts(pool);
  const sprints = releaseSprints(pool);
  const shown = applyCrFilter(pool, filter, query, releasedIn || undefined);
  // Sprints up to the running one, oldest first: to count how long a CR has waited.
  const pastSprints = useMemo(() => data.sprints.filter((s) => s.state !== "future").map((s) => s.name), [data.sprints]);
  const FILTERS: [CrFilter, string][] = [
    ["all", "All"],
    ["building", "Building"],
    ["develop", "In develop"],
    ["release", "MR into release"],
    ["released", "Released"],
  ];
  return (
    <>
      {(data.gitlabErrors ?? []).length > 0 && (
        <div class="card" style={{ padding: "12px 16px", color: "#93550a", background: "var(--amber-soft)", display: "flex", flexDirection: "column", gap: "4px" }}>
          {data.gitlabErrors.map((e) => (
            <span key={e.id}>{e.error?.message ?? `GitLab can't read ${e.group ? "group" : "project"} ${e.id}.`}</span>
          ))}
          <span style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            Skipped: CRs from the other groups and projects still show.
            <button class="btn ghost sm" onClick={() => goSettings("gitlab")}>
              Fix in Settings → GitLab
            </button>
          </span>
        </div>
      )}
      {data.jiraError && (
        <div class="card" style={{ padding: "12px 16px", color: "#93550a", background: "var(--amber-soft)" }}>
          Jira: {data.jiraError.message} CRs still show from GitLab, without titles or sprint names.
        </div>
      )}
      <div class="card enter" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
        <div class="filters">
          <Segmented<CrOwner>
            label="Whose CRs"
            value={owner}
            onChange={setOwner}
            options={[
              { id: "all", label: `All CRs · ${data.items.length}` },
              { id: "mine", label: `Mine · ${mineList.length}` },
            ]}
          />
          <label class="search" style={{ width: "280px", height: "36px" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input placeholder="Search key, title, repo or branch" aria-label="Search CRs" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          </label>
          {FILTERS.map(([id, label]) => (
            <button key={id} class={`chip-btn ${filter === id ? "on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label} <span class="c">{counts[id]}</span>
            </button>
          ))}
          <span style={{ flex: 1 }} />
          {sprints.length > 0 && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span class="time">Released in</span>
              <select class="select" value={releasedIn} onChange={(e) => setReleasedIn(e.currentTarget.value)} aria-label="Released in sprint">
                <option value="">Any sprint</option>
                {sprints.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {data.sprints.length === 0 && <span class="time">Set a board in Settings &gt; Sprint to see sprint names instead of dates.</span>}
      </div>

      <div class="card enter" style={{ padding: 0, overflow: "hidden" }}>
        <div class="cr-row head">
          <span>CR</span>
          <span>Flow</span>
          <span>Started</span>
          <span>Develop</span>
          <span>Release</span>
          <span />
        </div>
        {shown.length === 0 && (
          <EmptyBox icon="branch" title={data.items.length ? (owner === "mine" && mineList.length === 0 ? "No CR of yours: no MR by you and none of your Jira tasks under these epics" : "No CR matches") : "No cr/<EPIC> branches found"}>
            {data.items.length ? null : <span class="time">CRs come from MRs into or out of cr/&lt;EPIC-KEY&gt; branches in your GitLab groups.</span>}
          </EmptyBox>
        )}
        {shown.map((c) => (
          <CrRow key={c.key} c={c} open={!!open[c.key]} onOpen={() => setOpen({ ...open, [c.key]: !open[c.key] })} waited={waitingSprints(c, pastSprints)} />
        ))}
      </div>
    </>
  );
}

function Flow({ stage }: { stage: CrStage }) {
  const at = STAGE_ORDER.indexOf(stage);
  const step = (done: boolean, active: boolean, wait: boolean) => (done ? "ok" : active ? (wait ? "queue" : "run") : "wait");
  const steps: [string, string][] = [
    ["Build", step(at > 0, at === 0, false)],
    ["Develop", step(at >= 2, at === 1, true)],
    ["Release", step(at === 4, at === 3, true)],
  ];
  return (
    <span class="wf">
      {steps.map(([label, k], i) => (
        <Fragment key={label}>
          {i > 0 && <i class={`we ${k === "ok" ? "ok" : ""}`} />}
          <span class={`wn ${k}`}>{label}</span>
        </Fragment>
      ))}
    </span>
  );
}

function MrLink({ mr }: { mr: CrMr }) {
  return (
    <a
      href={mr.url}
      class="code"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openExternal(mr.url);
      }}
    >
      {mr.reference.slice(mr.reference.lastIndexOf("!"))}
    </a>
  );
}

function CrRow({ c, open, onOpen, waited }: { c: CrItem; open: boolean; onOpen: () => void; waited?: number }) {
  const st = STAGE[c.stage];
  const releaseMr = c.repos.map((r) => r.release).find((m) => m?.state === "opened");
  const developMr = c.repos.map((r) => r.develop).find((m) => m?.state === "opened");
  return (
    <div class={`dgrp ${open ? "open" : ""}`}>
      <div class="cr-row" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}>
        <span class="cr-key">
          <span>
            {c.jiraUrl ? (
              <a
                href={c.jiraUrl}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openExternal(c.jiraUrl!);
                }}
              >
                <b>{c.key}</b>
              </a>
            ) : (
              <b>{c.key}</b>
            )}
            {c.jiraStatus && <span class="pill grey" style={{ height: "20px", marginLeft: "8px" }}>{c.jiraStatus}</span>}
          </span>
          <small title={c.summary}>{c.summary ?? `${c.repos.length} ${c.repos.length === 1 ? "repo" : "repos"}`}</small>
        </span>
        <span>
          <Flow stage={c.stage} />
          <span class={`wf-note t-${st.tone}`}>
            {st.label}
            {waited !== undefined && waited > 0 ? ` · waiting ${waited} ${waited === 1 ? "sprint" : "sprints"}` : ""}
          </span>
        </span>
        <span class="cr-cell">
          <b>{when(c.startedAt, c.startedSprint) ?? "—"}</b>
          {c.workSprints.length > 1 && <small>built in {c.workSprints.join(", ")}</small>}
        </span>
        <span class="cr-cell">
          {c.developAt ? (
            <>
              <b>{when(c.developAt, c.developSprint)}</b>
              <small>{shortDate(c.developAt)}</small>
            </>
          ) : developMr ? (
            <>
              <b class="t-queue">MR open</b>
              <small>
                <MrLink mr={developMr} />
              </small>
            </>
          ) : (
            <span class="time">not yet</span>
          )}
        </span>
        <span class="cr-cell">
          {c.releasedAt ? (
            <>
              <b class="t-ok">{when(c.releasedAt, c.releasedSprint)}</b>
              <small>
                <span class="code">{c.releaseBranch}</span> · {shortDate(c.releasedAt)}
              </small>
            </>
          ) : releaseMr ? (
            <>
              <b class="t-queue">MR open</b>
              <small>
                into <span class="code">{releaseMr.targetBranch}</span> <MrLink mr={releaseMr} />
              </small>
            </>
          ) : (
            <span class="time">not released</span>
          )}
        </span>
        <span class="d-act">
          <span class="xp" aria-hidden="true">
            <svg width="14" height="14">
              <use href="#i-chev" />
            </svg>
          </span>
        </span>
      </div>
      {open && (
        <div class="dx">
          <table class="t plan">
            <thead>
              <tr>
                <th>Repo</th>
                <th>Stage</th>
                <th>Features into {c.repos[0]?.crBranch ?? "cr"}</th>
                <th>Into develop</th>
                <th>Into release</th>
              </tr>
            </thead>
            <tbody>
              {c.repos.map((r) => (
                <tr key={r.project}>
                  <td>
                    <span class="code">{r.project}</span>
                  </td>
                  <td>
                    <span class={`wf-note t-${STAGE[r.stage].tone}`} style={{ marginTop: 0 }}>
                      {STAGE[r.stage].label}
                    </span>
                  </td>
                  <td>
                    {r.mergedFeatures} merged{r.openFeatures ? `, ${r.openFeatures} open` : ""}
                  </td>
                  <td>{r.develop ? <MrCell mr={r.develop} /> : <span class="time">—</span>}</td>
                  <td>{r.release ? <MrCell mr={r.release} /> : <span class="time">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MrCell({ mr }: { mr: CrMr }) {
  return (
    <span>
      <MrLink mr={mr} /> <span class="time">{mr.state === "merged" ? `merged ${mr.mergedAt ? shortDate(mr.mergedAt) : ""}` : mr.state}</span>
      {mr.sprint && <span class="pill grey" style={{ height: "20px", marginLeft: "6px" }}>{mr.sprint}</span>}
      {!mr.targetBranch.startsWith("develop") && <span class="code muted" style={{ marginLeft: "6px" }}>{mr.targetBranch}</span>}
    </span>
  );
}
