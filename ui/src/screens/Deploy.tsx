// Deploy: every component's latest tag, the tag a branch would get next, and the tag pipeline as
// a workflow (stage chips, expandable to a canvas of jobs). Pick components (one by one, a group,
// a saved set) and create their tags in one go; run the next manual job or retry a failed one.
// Every write is planned from GitLab first.

import { Fragment } from "preact";
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { BatchTagPlan } from "../bindings/BatchTagPlan";
import type { Bump } from "../bindings/Bump";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { DeployData } from "../bindings/DeployData";
import type { DeployJob } from "../bindings/DeployJob";
import type { DeployStage } from "../bindings/DeployStage";
import type { EnvDeploy } from "../bindings/EnvDeploy";
import type { PipelineStatus } from "../bindings/PipelineStatus";
import type { TagResult } from "../bindings/TagResult";
import type { TagWatch } from "../bindings/TagWatch";
import type { VersionTag } from "../bindings/VersionTag";
import { EmptyBox, SourceView, copyText, goSettings, openExternal, useFocusRequest, usePersistentState } from "../components/common";
import { Dialog, Page, Segmented } from "../components/layout";
import { CompIcon } from "../components/CompIcon";
import { Glyph } from "../components/sprite";
import { on } from "../events";
import { clockTime, relativeTime } from "../lib/format";
import { scrollToElement } from "../lib/smoothScroll";
import {
  actionLabel,
  aheadOf,
  applyFilter,
  canTag,
  hasNew,
  filterCounts,
  groupsOf,
  keepSelectable,
  nextAction,
  flowStages,
  jobElapsed,
  nextTag,
  pipelineLine,
  pipelineTone,
  quickPicks,
  tagLabel,
  type DeployFilter,
} from "../lib/deploy";
import { branchTone, deployingEnvs, direction, envName, envSlots, liveEnvs, shortTag, type EnvSlot } from "../lib/redeploy";
import { board, refresh, settings, toast } from "../store";

function reload() {
  refresh(["deploy"]).catch((e) => toast(asUiError(e).message, "error"));
}

/** Pipeline status → workflow node class. */
function st(s: PipelineStatus): "ok" | "run" | "fail" | "manual" | "wait" | "skip" {
  if (s === "success") return "ok";
  if (s === "running") return "run";
  if (s === "failed") return "fail";
  if (s === "manual") return "manual";
  if (s === "skipped" || s === "canceled") return "skip";
  return "wait";
}

export function Deploy() {
  const b = board.value;
  const data = b?.deploy.data ?? undefined;
  const branches = settings.value?.config.deploy.branches ?? ["develop"];
  const [branch, setBranch] = usePersistentState("deploy.branch", branches[0] ?? "develop");
  const from = branches.includes(branch) ? branch : (branches[0] ?? "develop");
  const list = data?.components ?? [];
  const ahead = list.filter((c) => canTag(c, from)).length;
  const sub = data ? `${list.length} components · ${groupsOf(list).length} groups · ${ahead} with new commits on ${from}` : "Create deploy tags and follow their pipelines";
  const current = list.filter((c) => c.latestTag).map((c) => c.latestTag!);

  return (
    <Page
      title="Deploy"
      sub={sub}
      right={
        <button class="btn ghost sm" disabled={!current.length} onClick={() => copyText(current.join("\n"))}>
          Copy all current tags
        </button>
      }
    >
      <SourceView state={b?.deploy} title="deploy components" tokenTab="gitlab" onRetry={reload}>
        {(d: DeployData) =>
          d.components.length === 0 ? (
            <div class="card">
              <EmptyBox icon="rocket" title="No deploy components yet">
                <button class="btn ghost sm" onClick={() => goSettings("deploy")}>
                  Add them in Settings
                </button>
              </EmptyBox>
            </div>
          ) : (
            <DeployBody list={d.components} branches={branches} branch={from} onBranch={setBranch} />
          )
        }
      </SourceView>
    </Page>
  );
}

function DeployBody({ list, branches, branch, onBranch }: { list: DeployComponent[]; branches: string[]; branch: string; onBranch: (b: string) => void }) {
  const presets = settings.value?.config.deploy.presets ?? [];
  const [bump, setBump] = usePersistentState<Bump>("deploy.bump", "patch");
  const [filter, setFilter] = usePersistentState<DeployFilter>("deploy.filter", "all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = usePersistentState<string[]>("deploy.selected", []);
  const [showPicked, setShowPicked] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [focus, setFocus] = useState<string | null>(null);
  const [batch, setBatch] = useState<{
    planId: string;
    plan: BatchTagPlan;
  } | null>(null);
  const [results, setResults] = useState<TagResult[] | null>(null);
  const [savePreset, setSavePreset] = useState(false);
  const [busy, setBusy] = useState(false);
  const watches = useWatches();

  useFocusRequest("deploy", (name) => {
    setQuery("");
    setFilter("all");
    setFocus(name);
    setExpanded((x) => ({ ...x, [name]: true }));
    setTimeout(() => {
      const el = document.getElementById(`dep-${name}`);
      if (el) scrollToElement(el, { block: "center" });
    }, 60);
  });

  const selected = useMemo(() => keepSelectable(list, picked, branch), [list, picked, branch]);
  const counts = filterCounts(list, selected, branch);
  const shown = applyFilter(list, filter, selected, branch, query);
  const groups = groupsOf(shown);
  const picks = quickPicks(list, presets, branch);
  const toggle = (names: string[], on: boolean) => setPicked(on ? [...new Set([...selected, ...names])] : selected.filter((n) => !names.includes(n)));
  const taggableShown = shown.filter((c) => canTag(c, branch)).map((c) => c.name);
  const allOn = taggableShown.length > 0 && taggableShown.every((n) => selected.includes(n));
  const newTags = selected.map((n) => ({
    name: n,
    tag: nextTag(list.find((c) => c.name === n)!, bump),
  }));

  const create = async () => {
    setBusy(true);
    try {
      if (selected.length === 1) {
        const { planId } = await api.deployPlanTag(selected[0], branch, bump);
        const result = await api.deployCreateTag(planId);
        if (result) {
          setResults([result]);
          if (result.ok) setPicked([]);
        }
      } else {
        setBatch(await api.deployPlanBatch(selected, branch, bump));
      }
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const runBatch = async () => {
    if (!batch) return;
    setBusy(true);
    try {
      const out = await api.deployCreateBatch(batch.planId);
      setBatch(null);
      setResults(out);
      setPicked(selected.filter((n) => !out.some((r) => r.ok && r.component === n)));
    } catch (e) {
      toast(asUiError(e).message, "error");
      setBatch(null);
    } finally {
      setBusy(false);
    }
  };

  const FILTERS: [DeployFilter, string][] = [
    ["all", "All"],
    ["ahead", "New commits"],
    ["selected", "Selected"],
    ["failed", "Pipeline failed"],
  ];

  return (
    <>
      <div
        class="card enter"
        style={{
          padding: "16px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        <div class="filters">
          <label class="search" style={{ width: "260px", height: "36px" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input placeholder="Search components or repos" aria-label="Search components" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          </label>
          {FILTERS.map(([id, label]) => (
            <button key={id} class={`chip-btn ${filter === id ? "on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}{" "}
              <span class="c" style={id === "failed" && counts.failed && filter !== id ? { color: "#b42318" } : undefined}>
                {counts[id]}
              </span>
            </button>
          ))}
          <span style={{ flex: 1 }} />
          {branches.length > 1 && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <span class="time">From branch</span>
              <Segmented<string> label="From branch" value={branch} onChange={onBranch} options={branches.map((b) => ({ id: b, label: b }))} />
            </span>
          )}
        </div>
        <div class="filters">
          <span class="time">Quick pick</span>
          {picks.map((p) => (
            <button key={p.id} class="chip-btn" title={p.names.join(", ")} onClick={() => setPicked(p.names)}>
              {p.label} · {p.names.length}
            </button>
          ))}
          {selected.length > 0 && (
            <button class="chip-btn" onClick={() => setSavePreset(true)}>
              + Save selection
            </button>
          )}
          <span style={{ flex: 1 }} />
          <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
            <span class="time">Bump</span>
            <Segmented<Bump>
              label="Version bump"
              value={bump}
              onChange={setBump}
              options={[
                { id: "patch", label: "patch" },
                { id: "minor", label: "minor" },
                { id: "major", label: "major" },
              ]}
            />
          </span>
        </div>
      </div>

      <div class="card enter" style={{ padding: 0, marginTop: "16px", overflow: "hidden" }}>
        <div class="drow head">
          <span>
            <input type="checkbox" aria-label="Select all" checked={allOn} disabled={!taggableShown.length} onChange={() => toggle(taggableShown, !allOn)} />
          </span>
          <span>Component</span>
          <span>Current tag → new tag</span>
          <span>New commits</span>
          <span>Pipeline of current tag</span>
          <span />
        </div>
        {shown.length === 0 && <EmptyBox icon="search" title="No components match this filter" />}
        {groups.map((g) => {
          const names = g.items.filter((c) => canTag(c, branch)).map((c) => c.name);
          const gOn = names.length > 0 && names.every((n) => selected.includes(n));
          return (
            <Fragment key={g.id}>
              {groups.length > 1 || g.items.length > 1 ? (
                <div class="drow group">
                  <span>
                    <input type="checkbox" aria-label={`Select group ${g.label}`} checked={gOn} disabled={!names.length} onChange={() => toggle(names, !gOn)} />
                  </span>
                  <span>
                    {g.label} <span class="code">{g.id}</span>
                  </span>
                  <span class="time" style={{ gridColumn: "span 4" }}>
                    {g.items.length} {g.items.length === 1 ? "component" : "components"} · {names.length} with new commits
                  </span>
                </div>
              ) : null}
              {g.items.map((c) => (
                <ComponentRow
                  key={c.name}
                  c={c}
                  branch={branch}
                  bump={bump}
                  selected={selected.includes(c.name)}
                  focused={focus === c.name}
                  open={!!expanded[c.name]}
                  onOpen={() => setExpanded({ ...expanded, [c.name]: !expanded[c.name] })}
                  watch={watches[c.name]}
                  onToggle={() => toggle([c.name], !selected.includes(c.name))}
                />
              ))}
            </Fragment>
          );
        })}
      </div>

      {selected.length > 0 && (
        <div class="bar-float" role="region" aria-label="Selected components">
          <b style={{ whiteSpace: "nowrap" }}>{selected.length} selected</b>
          <SelectedChips tags={newTags} onRemove={(n) => toggle([n], false)} onMore={() => setShowPicked(true)} />
          <span class="time" style={{ whiteSpace: "nowrap" }}>
            from {branch}
          </span>
          <button class="btn ghost sm" onClick={() => setPicked([])}>
            Clear
          </button>
          <button class="btn ghost sm" onClick={() => copyText(newTags.map((t) => t.tag).join("\n"))}>
            Copy tags
          </button>
          <button class="btn sm" disabled={busy} onClick={create}>
            <Glyph name="rocket" size={16} />
            {busy ? "Checking…" : `Create ${selected.length} ${selected.length === 1 ? "tag" : "tags"}`}
          </button>
        </div>
      )}
      {batch && <BatchDialog batch={batch} redeploy={list.filter((c) => !hasNew(c, batch.plan.branch)).map((c) => c.name)} busy={busy} onClose={() => setBatch(null)} onConfirm={runBatch} />}
      {results && <ResultsDialog results={results} watches={watches} onClose={() => setResults(null)} />}
      {savePreset && <SavePresetDialog names={selected} onClose={() => setSavePreset(false)} />}
      {showPicked && selected.length > 0 && (
        <PickedDialog
          rows={newTags.map((t) => ({ ...t, current: list.find((c) => c.name === t.name)?.latestTag, ahead: aheadOf(list.find((c) => c.name === t.name)!, branch) }))}
          branch={branch}
          onRemove={(n) => toggle([n], false)}
          onClose={() => setShowPicked(false)}
        />
      )}
    </>
  );
}

/** Latest pipeline report per component for tags created in this session. */
// Watches live outside the screen so leaving Deploy and coming back keeps "waiting for the pipeline".
const watchState = signal<Record<string, TagWatch>>({});
let watching = false;

function useWatches(): Record<string, TagWatch> {
  if (!watching) {
    watching = true;
    void on("deploy://watch", (w) => {
      watchState.value = { ...watchState.value, [w.component]: w };
      if (w.done && w.pipeline?.status === "failed") toast(`Pipeline of ${w.tag} failed`, "error");
      else if (w.done && w.pipeline?.status === "success") toast(`Pipeline of ${w.tag} finished`, "ok");
      else if (w.done && w.pipeline?.status === "manual") toast(`${w.tag} is waiting for you to run the next step`, "info");
      else if (w.timedOut) toast(w.pipeline ? `Pipeline of ${w.tag} is still running after 2 hours` : `GitLab didn't start a pipeline for ${w.tag}`, "info");
    });
  }
  return watchState.value;
}

const CopyIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
    <rect x="8" y="8" width="12" height="12" rx="2.5" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </svg>
);

function TagChip({ tag, label, isNew }: { tag: string; label?: string; isNew?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <span class={`tagc ${isNew ? "new" : ""}`}>
      {label ?? tag}
      <button
        class={`cp ${done ? "done" : ""}`}
        aria-label={`Copy ${tag}`}
        title="Copy"
        onClick={() => {
          void copyText(tag);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        }}
      >
        <CopyIcon />
      </button>
    </span>
  );
}

function StageFlow({ stages }: { stages: DeployStage[] }) {
  const flow = flowStages(stages);
  // The first stage that isn't done yet and is still pending is queued in GitLab: show it as such.
  const next = flow.findIndex((s) => s.status !== "success" && s.status !== "skipped");
  return (
    <span class="wf">
      {flow.map((s, i) => {
        const k = i === next && s.status === "pending" ? "queue" : st(s.status);
        return (
          <Fragment key={s.label}>
            {i > 0 && <i class={`we ${k === "ok" ? "ok" : k === "fail" ? "fail" : k === "run" ? "run" : ""}`} />}
            <span class={`wn ${k === "skip" ? "wait" : k}`} title={`${s.label}: ${s.status}`}>
              {k === "manual" ? `▸ ${s.label}` : s.label}
            </span>
          </Fragment>
        );
      })}
    </span>
  );
}

function ComponentRow(props: { c: DeployComponent; branch: string; bump: Bump; selected: boolean; focused: boolean; open: boolean; onOpen: () => void; watch?: TagWatch; onToggle: () => void }) {
  const { c, branch, watch } = props;
  const taggable = canTag(c, branch);
  const n = aheadOf(c, branch);
  const head = c.branches.find((b) => b.name === branch);
  const action = nextAction(c.stages);
  const [running, setRunning] = useState(false);
  const [redeploy, setRedeploy] = useState(false);
  // Nothing new: the next tag only shows once picked, as a redeploy of the same commit.
  const next = taggable && ((n ?? 0) > 0 || props.selected) ? nextTag(c, props.bump) : undefined;

  const run = async () => {
    if (!action) return;
    setRunning(true);
    try {
      const { planId } = await api.deployPlanJob(c.name, action.job.id, action.job.action!);
      if (await api.deployRunJob(planId)) toast(`${actionLabel(action)} started for ${c.name}`, "ok");
    } catch (e) {
      toast(asUiError(e).message, "error");
      reload();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div id={`dep-${c.name}`} class={`dgrp ${props.open ? "open" : ""}`} style={props.focused ? { boxShadow: "inset 3px 0 0 var(--blue)" } : undefined}>
      <div class="drow">
        <span>
          <input
            type="checkbox"
            aria-label={`Select ${c.name}`}
            checked={props.selected}
            disabled={!taggable}
            title={taggable ? ((n ?? 0) > 0 ? undefined : "No new commits: tagging redeploys the same commit") : c.error ? c.error.message : `${branch} doesn't exist in this project`}
            onChange={props.onToggle}
          />
        </span>
        <span class="comp">
          <CompIcon icon={c.icon} color={c.color} />
          <span style={{ minWidth: 0 }}>
            <b>{c.name}</b>
            <small title={c.project}>{c.project}</small>
          </span>
        </span>
        <span>
          {c.latestTag ? <TagChip tag={c.latestTag} /> : <span class="time">No tag yet</span>}
          {next && (
            <>
              {" → "}
              <TagChip tag={next} isNew />
            </>
          )}
        </span>
        <span>
          {c.error ? (
            <span style={{ color: "#b42318", fontSize: "12px" }}>{c.error.message}</span>
          ) : n ? (
            <>
              <b>+{n >= 100 ? "99+" : n} commits</b>
              <br />
              {head?.shortSha && (
                <span class="code" title={head.title}>
                  {head.shortSha}
                </span>
              )}
            </>
          ) : (
            <span class={`cm-note ${head?.missing ? "warn" : ""}`}>{head?.missing ? `no ${branch} branch` : "no new commits"}</span>
          )}
        </span>
        <span>
          {watch && watch.tag !== c.latestTag && (
            <span class="wf-note" style={{ marginTop: 0, marginBottom: "4px" }}>
              <span class="tagc new">{watch.tag}</span> {watch.pipeline ? `pipeline ${watch.pipeline.rawStatus}` : "waiting for the pipeline…"}
              {watch.timedOut ? ", over 2 hours" : ""}
            </span>
          )}
          {c.stages?.length ? <StageFlow stages={c.stages} /> : null}
          <span class={`wf-note t-${pipelineTone(c, watch)}`}>{pipelineLine(c, watch)}</span>
        </span>
        <span class="d-act">
          {c.latestTag && !c.error && (
            <button class="xp rd-btn" aria-label={`Redeploy an older tag of ${c.name}`} title="Redeploy an older tag to dev / uat…" onClick={() => setRedeploy(true)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8.3" />
                <path d="M3 3.5v4.8h4.8" />
                <path d="M12 7.5V12l3 1.8" />
              </svg>
            </button>
          )}
          {action && (
            <button class={`btn sm ${action.job.action === "retry" ? "danger" : ""}`} disabled={running} onClick={run}>
              {running ? "Starting…" : actionLabel(action)}
            </button>
          )}
          {c.stages?.length ? (
            <button class="xp" aria-label={props.open ? "Hide pipeline" : "Show pipeline"} aria-expanded={props.open} onClick={props.onOpen}>
              <svg width="14" height="14" aria-hidden="true">
                <use href="#i-chev" />
              </svg>
            </button>
          ) : null}
        </span>
      </div>
      {props.open && c.stages?.length ? (
        <div class="dx">
          <Canvas stages={c.stages} />
          <div class="dx-foot">
            <span class="time">
              {pipelineNo(c.pipeline?.url) ? `Pipeline #${pipelineNo(c.pipeline?.url)}` : "Pipeline"} · {c.latestTag}
              {c.latestAt ? ` · tagged ${clockTime(c.latestAt)}` : ""}
            </span>
            <span style={{ flex: 1 }} />
            <button class="btn ghost sm" onClick={() => setRedeploy(true)}>
              Redeploy older tag…
            </button>
            {action?.job.action === "retry" && action.job.url ? (
              <button class="btn ghost sm" onClick={() => openExternal(action.job.url!)}>
                View log
              </button>
            ) : (
              !action &&
              c.pipeline?.url && (
                <button class="btn ghost sm" onClick={() => openExternal(c.pipeline!.url!)}>
                  Open in GitLab
                </button>
              )
            )}
            {action && (
              <button class={`btn sm ${action.job.action === "retry" ? "danger" : ""}`} disabled={running} onClick={run}>
                {running ? "Starting…" : `${action.job.action === "retry" ? "Retry" : "Run"} ${action.job.name}`}
              </button>
            )}
          </div>
        </div>
      ) : null}
      {redeploy && <RedeployDialog c={c} onClose={() => setRedeploy(false)} />}
    </div>
  );
}

/**
 * Deploy an earlier tag again: pick one of the component's version tags, then a job of that tag's
 * pipeline (dev, uat…) to run again. GitLab is checked again and the OS asks before it starts.
 * The strip on top says which tag each environment runs now; the list marks them too.
 */
function RedeployDialog({ c, onClose }: { c: DeployComponent; onClose: () => void }) {
  const [tags, setTags] = useState<VersionTag[] | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  // undefined: loading; null: the tag has no pipeline.
  const [stages, setStages] = useState<DeployStage[] | null | undefined>(undefined);
  // undefined: loading; null: could not be read (the dialog still works without it).
  const [envs, setEnvs] = useState<EnvDeploy[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  // The first stage builds and tests; deploying means the later ones (dev, uat…).
  const [allJobs, setAllJobs] = useState(false);
  const shown = stages && stages.length > 1 && !allJobs ? stages.slice(1) : stages;
  const picked = tags?.find((t) => t.tag === tag);
  const slots = useMemo(() => envSlots(envs ?? [], c.stages), [envs, c.stages]);
  const branchOf = (name?: string) => tags?.find((t) => t.tag === name)?.branch;

  useEffect(() => {
    api
      .deployTags(c.name)
      .then((list) => {
        setTags(list);
        // The tag before the current one is the usual pick (a rollback).
        setTag((list.find((t) => t.tag !== c.latestTag) ?? list[0])?.tag ?? null);
      })
      .catch((e) => setError(asUiError(e).message));
    api
      .deployEnvTags(c.name)
      .then(setEnvs)
      .catch(() => setEnvs(null));
  }, [c.name]);

  useEffect(() => {
    if (!tag) return;
    let live = true;
    setStages(undefined);
    api
      .deployTagStages(c.name, tag)
      .then((s) => live && setStages(s))
      .catch((e) => live && (setError(asUiError(e).message), setStages(null)));
    return () => {
      live = false;
    };
  }, [tag]);

  // Keep the picked tag in view when it is chosen from the strip.
  useEffect(() => {
    if (tag) document.getElementById(`rd-${tag}`)?.scrollIntoView({ block: "nearest" });
  }, [tag]);

  const run = async (job: DeployJob) => {
    if (!tag) return;
    setBusy(job.id);
    try {
      const { planId } = await api.deployPlanRedeploy(c.name, tag, job.id);
      if (await api.deployRunJob(planId)) {
        toast(`Deploying ${tag} to ${envName(job.name)}`, "ok");
        onClose();
      }
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      title={`Redeploy an older tag · ${c.name}`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span class="time" style={{ flex: 1 }}>
            Runs the job of that tag's pipeline again, so the environment goes back to that version. You confirm before it starts.
          </span>
          <button class="btn ghost sm" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {error && <p style={{ color: "#b42318", margin: "0 0 10px", fontSize: "13px" }}>{error}</p>}
      <EnvStrip slots={slots} envs={envs} prefix={c.tagPrefix} branchOf={branchOf} picked={tag} onPick={setTag} />
      <div class="rd-grid">
        <div class="rd-tags" role="listbox" aria-label="Tags">
          {tags === null ? (
            <span class="time">Reading tags…</span>
          ) : tags.length === 0 ? (
            <span class="time">No version tags yet.</span>
          ) : (
            tags.map((t) => {
              const on = liveEnvs(slots, t.tag);
              const going = deployingEnvs(slots, t.tag);
              return (
                <button key={t.tag} id={`rd-${t.tag}`} role="option" aria-selected={t.tag === tag} class={`rd-tag ${t.tag === tag ? "on" : ""}`} onClick={() => setTag(t.tag)}>
                  <span class="rd-tag-l1">
                    <b class="code" title={t.tag}>
                      {shortTag(t.tag, c.tagPrefix)}
                    </b>
                    {t.tag === c.latestTag && <span class="rd-latest">latest</span>}
                    <span class="time">{t.at ? relativeTime(t.at) : ""}</span>
                  </span>
                  <span class="rd-tag-l2">
                    {t.branch ? <BranchChip branch={t.branch} /> : <span class="rd-nobranch">branch not recorded</span>}
                    {on.map((s) => (
                      <span key={s.job} class="env-chip live" title={`${c.name} on ${s.env} runs ${t.tag}`}>
                        {s.env}
                      </span>
                    ))}
                    {going.map((s) => (
                      <span key={s.job} class="env-chip going" title={`Being deployed to ${s.env} now`}>
                        → {s.env}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })
          )}
        </div>
        <div class="rd-jobs">
          {picked && (
            <div class="rd-head">
              <div class="rd-head-t">
                <b class="code">{picked.tag}</b>
                <span class="time">{picked.at ? `tagged ${relativeTime(picked.at)}` : ""}</span>
              </div>
              <TagOrigin component={c.name} tag={picked} />
            </div>
          )}
          {!tag ? null : stages === undefined ? (
            <span class="time">Reading the pipeline of {tag}…</span>
          ) : stages === null || stages.length === 0 ? (
            <span class="time">{tag} has no pipeline to run again.</span>
          ) : (
            [
              ...shown!.map((s) => (
                <div key={s.name} class="rd-stage">
                  {s.jobs.map((j) => {
                    const slot = slots.find((x) => x.job === j.name);
                    const now = slot?.live?.tag;
                    const dir = tags && now ? direction(tags, now, tag) : undefined;
                    const isEnv = !!slot;
                    return (
                      <div key={j.id} class={`rd-job ${dir === "same" ? "is-live" : ""}`}>
                        <div class="rd-job-l1">
                          {isEnv ? <span class="env-chip big">{slot.env}</span> : <span class={`sdot t-${st(j.status)}`} />}
                          <b>{j.name}</b>
                          <span class="time">this tag: {j.rawStatus === "manual" ? "not run yet" : j.rawStatus}</span>
                          <span style={{ flex: 1 }} />
                          {j.action && (
                            <button class={`btn sm ${dir === "same" || !isEnv ? "ghost" : dir === "older" ? "amber" : ""}`} disabled={busy !== null} onClick={() => run(j)}>
                              {busy === j.id ? "Checking…" : !isEnv ? (j.action === "play" ? "Run" : "Run again") : dir === "same" ? "Deploy again" : dir === "older" ? `Roll back ${slot.env}` : `Deploy to ${slot.env}`}
                            </button>
                          )}
                        </div>
                        {isEnv && (
                          <div class="rd-job-l2">
                            {envs === undefined ? (
                              <span class="time">Reading what {slot.env} runs…</span>
                            ) : dir === "same" ? (
                              <span class="rd-now same">
                                <i class="live-dot" /> {slot.env} runs this tag now
                              </span>
                            ) : now ? (
                              <span class="rd-now">
                                Now on {slot.env}: <b class="code">{now}</b>
                                {branchOf(now) && <BranchChip branch={branchOf(now)!} small />}
                                {slot.live?.finishedAt && <span class="time"> · {relativeTime(slot.live.finishedAt)}</span>}
                                {dir === "older" && <span class="rd-dir older">↓ rollback</span>}
                                {dir === "newer" && <span class="rd-dir newer">↑ upgrade</span>}
                              </span>
                            ) : (
                              <span class="time">{envs === null ? `Couldn't read what ${slot.env} runs.` : `No tag deployed to ${slot.env} yet.`}</span>
                            )}
                            {slot.live?.deploying && slot.live.deploying !== now && (
                              <span class="rd-now going">
                                <i class="live-dot run" /> deploying <b class="code">{slot.live.deploying}</b> now
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )),
              stages.length > 1 && (
                <button key="all" class="link-btn" style={{ alignSelf: "flex-start", fontSize: "13px" }} onClick={() => setAllJobs(!allJobs)}>
                  {allJobs ? `Hide ${stages[0].name} jobs` : `Show all jobs (${stages[0].name} too)`}
                </button>
              ),
            ]
          )}
        </div>
      </div>
    </Dialog>
  );
}

const BranchIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
    <circle cx="6" cy="5" r="2.2" />
    <circle cx="6" cy="19" r="2.2" />
    <circle cx="18" cy="7" r="2.2" />
    <path d="M6 7.2v9.6M18 9.2c0 4.5-6 3.6-11.4 7.6" />
  </svg>
);

/** A branch name as a tinted chip: develop violet, master green, release orange, hotfix red. */
function BranchChip({ branch, small }: { branch: string; small?: boolean }) {
  return (
    <span class={`br-chip ${branchTone(branch)} ${small ? "sm" : ""}`} title={`Branch ${branch}`}>
      <BranchIcon size={small ? 10 : 12} />
      {branch}
    </span>
  );
}

/** Which tag each environment runs now; a card opens that tag in the list. */
function EnvStrip(props: { slots: EnvSlot[]; envs: EnvDeploy[] | null | undefined; prefix: string; branchOf: (tag?: string) => string | undefined; picked: string | null; onPick: (tag: string) => void }) {
  const { slots, envs } = props;
  if (envs === null) return <p class="rd-envs-note">Couldn't read which tag each environment runs. You can still pick a tag below.</p>;
  if (envs !== undefined && !slots.length) return null;
  return (
    <div class="rd-envs" aria-label="What each environment runs now">
      <span class="rd-envs-h">Running now</span>
      {envs === undefined
        ? [0, 1].map((i) => <span key={i} class="rd-env skel" />)
        : slots.map((s) => {
            const t = s.live?.tag;
            const b = props.branchOf(t);
            return (
              <button key={s.job} class={`rd-env ${t && t === props.picked ? "on" : ""}`} disabled={!t} title={t ? `Show ${t}` : undefined} onClick={() => t && props.onPick(t)}>
                <span class="rd-env-h">
                  <span class="env-chip live">{s.env}</span>
                  {s.live?.deploying && <span class="env-chip going">deploying {shortTag(s.live.deploying, props.prefix)}</span>}
                </span>
                {t ? (
                  <>
                    <b class="code">{shortTag(t, props.prefix)}</b>
                    <span class="rd-env-m">
                      {b && <BranchChip branch={b} small />}
                      {s.live?.finishedAt && <span class="time">{relativeTime(s.live.finishedAt)}</span>}
                    </span>
                  </>
                ) : (
                  <span class="time">Nothing deployed yet</span>
                )}
              </button>
            );
          })}
    </div>
  );
}

/**
 * The new tags of the selection as chips, as many as fit on one line, then "+N" (which, like
 * clicking the row, opens the full list).
 */
function SelectedChips({ tags, onRemove, onMore }: { tags: { name: string; tag: string }[]; onRemove: (name: string) => void; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(tags.length);
  const key = tags.map((t) => t.tag).join(" ");
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      // Lay out every chip, then keep those that end before the room the "+N" chip needs.
      const chips = [...box.querySelectorAll<HTMLElement>(".selc:not(.more)")];
      chips.forEach((c) => (c.style.display = ""));
      const right = box.getBoundingClientRect().right;
      let n = chips.findIndex((c, i) => c.getBoundingClientRect().right > right - (i < chips.length - 1 ? 64 : 0));
      if (n === -1) n = chips.length;
      chips.forEach((c, i) => (c.style.display = i < n ? "" : "none"));
      setFit(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [key]);
  const hidden = tags.length - fit;
  return (
    <div class="sel-chips" ref={ref}>
      {tags.map((t) => (
        <span key={t.name} class="selc" title={`${t.name}: ${t.tag}`}>
          <span class="code">{tagLabel(t.name, t.tag)}</span>
          <button class="selx" aria-label={`Unselect ${t.name}`} onClick={() => onRemove(t.name)}>
            ×
          </button>
        </span>
      ))}
      {hidden > 0 && (
        <button class="selc more" onClick={onMore} title="See all selected tags">
          +{hidden}
        </button>
      )}
    </div>
  );
}

/** Every selected component with its current and new tag; unselect from here too. */
function PickedDialog({
  rows,
  branch,
  onRemove,
  onClose,
}: {
  rows: { name: string; tag: string; current?: string; ahead?: number }[];
  branch: string;
  onRemove: (name: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const shown = rows.filter((r) => `${r.name} ${r.tag}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Dialog
      title={`${rows.length} selected · new tags from ${branch}`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span style={{ flex: 1 }} />
          <button class="btn ghost sm" onClick={() => copyText(rows.map((r) => r.tag).join("\n"))}>
            Copy all tags
          </button>
          <button class="btn sm" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {rows.length > 8 && <input class="input" placeholder="Filter…" aria-label="Filter selected" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} style={{ marginBottom: "10px" }} />}
      <div style={{ maxHeight: "420px", overflow: "auto" }}>
        <table class="t plan">
          <thead>
            <tr>
              <th>Component</th>
              <th>Current tag → new tag</th>
              <th>New commits</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.name}>
                <td>
                  <b>{r.name}</b>
                </td>
                <td class="code tagcell">
                  <span class="muted">{r.current ?? "—"}</span> → <span style={{ color: "var(--blue-2)" }}>{r.tag}</span>
                </td>
                <td>{r.ahead ? `+${r.ahead}` : <span class="muted">none (redeploy)</span>}</td>
                <td style={{ textAlign: "right" }}>
                  <button class="icon-del" aria-label={`Remove ${r.name}`} title="Remove from the selection" onClick={() => onRemove(r.name)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}

/** Where a tag came from: the branch its message names, else the branches holding its commit. */
function TagOrigin({ component, tag }: { component: string; tag: VersionTag }) {
  const [branches, setBranches] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setBranches(null);
    setFailed(false);
    if (tag.branch || !tag.sha) return;
    let live = true;
    api
      .deployTagBranches(component, tag.sha)
      .then((b) => live && setBranches(b))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [tag.tag]);
  let text: preact.ComponentChildren;
  if (tag.branch)
    text = (
      <>
        Tagged from <BranchChip branch={tag.branch} />
      </>
    );
  else if (failed) text = "Couldn't read which branches hold this tag.";
  else if (!branches) text = "Finding the branch…";
  else if (!branches.length) text = "Its commit is on no branch any more.";
  else
    text = (
      <>
        Commit is on{" "}
        {branches.slice(0, 3).map((b) => (
          <BranchChip key={b} branch={b} small />
        ))}
        {branches.length > 3 && <span title={branches.slice(3).join("\n")}> +{branches.length - 3} more</span>}
      </>
    );
  return (
    <div class="rd-origin">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <circle cx="6" cy="5" r="2" />
        <circle cx="6" cy="19" r="2" />
        <circle cx="18" cy="8" r="2" />
        <path d="M6 7v10M18 10c0 4-6 3-11.5 7" />
      </svg>
      <span>{text}</span>
    </div>
  );
}

/** "…/-/pipelines/18311" → "18311". */
function pipelineNo(url?: string): string | undefined {
  return url?.match(/\/pipelines\/(\d+)/)?.[1];
}

/** The line under a job's name. `blocked`: an earlier stage failed, so this one won't start. */
function dur(j: DeployJob, blocked: boolean): string {
  if (j.status === "manual") return "manual";
  if (j.status === "skipped") return "skipped";
  if (j.status === "canceled") return "cancelled";
  if (j.rawStatus === "created") return blocked ? "blocked" : "waiting";
  const t = jobElapsed(j);
  if (!t) return j.status === "pending" ? "queued" : j.rawStatus;
  return j.status === "running" ? `running ${t}` : j.status === "failed" ? `failed after ${t}` : t;
}

const JOB_ICON: Record<string, preact.JSX.Element> = {
  ok: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  fail: <path d="M6 6l12 12M18 6L6 18" />,
  run: <path d="M12 3a9 9 0 1 0 9 9" />,
  manual: <path d="M8 5l11 7-11 7z" />,
  wait: <circle cx="12" cy="12" r="2" />,
  blocked: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l2.5 1.5" />
    </>
  ),
  skip: <path d="M5 12h14" />,
};

/** Stages as columns of job nodes, joined by curved edges coloured by state. */
function Canvas({ stages }: { stages: DeployStage[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const draw = () => {
    const c = ref.current;
    const svg = svgRef.current;
    if (!c || !svg) return;
    const r = c.getBoundingClientRect();
    if (!r.width) return;
    const z = r.width / c.offsetWidth || 1;
    svg.setAttribute("viewBox", `0 0 ${c.offsetWidth} ${c.offsetHeight}`);
    const cols = [...c.querySelectorAll<HTMLElement>(".wcol")];
    const out: string[] = [];
    for (let i = 0; i + 1 < cols.length; i++) {
      const from = [...cols[i].querySelectorAll<HTMLElement>(".jn")];
      const to = [...cols[i + 1].querySelectorAll<HTMLElement>(".jn")];
      for (const A of from)
        for (const B of to) {
          const ra = A.getBoundingClientRect();
          const rb = B.getBoundingClientRect();
          const x1 = (ra.right - r.left) / z;
          const y1 = (ra.top + ra.height / 2 - r.top) / z;
          const x2 = (rb.left - r.left) / z - 4;
          const y2 = (rb.top + rb.height / 2 - r.top) / z;
          const dx = (x2 - x1) / 2;
          const sa = A.dataset.s;
          const sb = B.dataset.s;
          const cls = sb === "fail" ? "fail" : sb === "run" ? "run" : sa === "ok" && (sb === "ok" || sb === "manual") ? "ok" : "wait";
          out.push(`<path class="${cls}" d="M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}"/><circle class="${cls}" cx="${x2}" cy="${y2}" r="3.5"/>`);
        }
    }
    svg.innerHTML = out.join("");
  };
  useLayoutEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [stages]);
  return (
    <div
      class="wfc"
      ref={ref}
      style={{
        gridTemplateColumns: stages.length > 1 ? `1.25fr repeat(${stages.length - 1}, minmax(0, 1fr))` : "minmax(0, 1fr)",
      }}
    >
      <svg class="edges" ref={svgRef} aria-hidden="true" />
      {stages.map((s, si) => (
        <div key={s.name} class="wcol">
          <span class="wh">{s.name.charAt(0).toUpperCase() + s.name.slice(1)}</span>
          {s.jobs.map((j) => {
            const k = st(j.status);
            const blocked = j.rawStatus === "created" && stages.slice(0, si).some((x) => x.status === "failed");
            return (
              <div key={j.id} class={`jn ${k}`} data-s={k} title={`${j.name}: ${j.rawStatus}`} onClick={() => j.url && openExternal(j.url)} style={{ cursor: j.url ? "pointer" : undefined }}>
                <span class="ji">
                  <svg
                    class={k === "run" && !blocked ? "spin" : undefined}
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill={k === "manual" ? "currentColor" : "none"}
                    stroke="currentColor"
                    stroke-width={blocked ? 2.4 : 3}
                    stroke-linecap="round"
                    aria-hidden="true"
                  >
                    {JOB_ICON[blocked ? "blocked" : k]}
                  </svg>
                </span>
                <span class="jt">
                  <b>{j.name}</b>
                  <small>{dur(j, blocked)}</small>
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function BatchDialog({ batch, redeploy, busy, onClose, onConfirm }: { batch: { plan: BatchTagPlan }; redeploy: string[]; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { plan } = batch;
  return (
    <Dialog
      title={`Create ${plan.items.length} tags from ${plan.branch}?`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span class="time" style={{ flex: 1 }}>
            The plan is valid for 5 minutes. GitLab is checked again before each tag.
          </span>
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={busy || plan.items.length === 0} onClick={onConfirm}>
            {busy ? "Creating…" : `Create ${plan.items.length} tags`}
          </button>
        </>
      }
    >
      <table class="t plan">
        <thead>
          <tr>
            <th>Component</th>
            <th>Tag</th>
            <th>Commit</th>
          </tr>
        </thead>
        <tbody>
          {plan.items.map((i) => (
            <tr key={i.component}>
              <td>
                <b>{i.component}</b>
                {redeploy.includes(i.component) && (
                  <span class="pill grey" style={{ marginLeft: "8px" }} title="No new commits: the new tag points at the same commit, to deploy it again">
                    Redeploy
                  </span>
                )}
              </td>
              <td class="code tagcell">
                <span class="muted">{i.previousTag ?? "—"}</span> → <span style={{ color: "var(--blue-2)" }}>{i.tagName}</span>
              </td>
              <td class="commit" title={i.commitTitle}>
                <span class="code muted">{i.shortSha}</span> {i.commitTitle}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {plan.skipped.length > 0 && (
        <div>
          <b>Skipping {plan.skipped.length}</b>
          {plan.skipped.map((s) => (
            <p key={s.component} class="muted" style={{ margin: "4px 0 0" }}>
              <b>{s.component}</b>: {s.reason}
            </p>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function ResultsDialog({ results, watches, onClose }: { results: TagResult[]; watches: Record<string, TagWatch>; onClose: () => void }) {
  const ok = results.filter((r) => r.ok).length;
  return (
    <Dialog
      title={ok === results.length ? `Created ${ok} ${ok === 1 ? "tag" : "tags"}` : `Created ${ok} of ${results.length} tags`}
      onClose={onClose}
      footer={
        <>
          <span class="grow" />
          <button class="btn sm" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <ul class="todo">
        {results.map((r) => {
          const w = watches[r.component];
          return (
            <li key={r.component} class={r.ok ? "ok" : "bad"}>
              <b>{r.component}</b> <span class="code">{r.tagName}</span>
              <small>{r.ok ? (w?.pipeline ? `pipeline ${w.pipeline.rawStatus}` : "waiting for the pipeline…") : r.error?.message}</small>
            </li>
          );
        })}
      </ul>
      <p class="muted" style={{ margin: 0 }}>
        TG Dock checks the new tags' pipelines every 10 seconds (for up to 2 hours) and notifies you when one fails, finishes or waits for you.
      </p>
    </Dialog>
  );
}

function SavePresetDialog({ names, onClose }: { names: string[]; onClose: () => void }) {
  const presets = settings.value?.config.deploy.presets ?? [];
  const [name, setName] = useState("");
  const clash = presets.some((p) => p.name === name.trim());
  const save = async () => {
    const next = [...presets.filter((p) => p.name !== name.trim()), { name: name.trim(), components: names }];
    const r = await api.deployPresetsSave(next);
    if (r.errors.length) toast(r.errors[0], "error");
    else {
      toast(`Saved "${name.trim()}"`, "ok");
      if (settings.value)
        settings.value = {
          ...settings.value,
          config: {
            ...settings.value.config,
            deploy: { ...settings.value.config.deploy, presets: next },
          },
        };
      onClose();
    }
  };
  return (
    <Dialog
      title="Save selection as a quick pick"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={!name.trim()} onClick={save}>
            {clash ? "Replace" : "Save"}
          </button>
        </>
      }
    >
      <div class="field">
        <label for="preset-name">Name</label>
        <input id="preset-name" class="input" placeholder="e.g. Payment" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <small>{names.join(", ")}</small>
        {clash && <small style={{ color: "#b54708" }}>A quick pick with this name exists; saving replaces it.</small>}
      </div>
    </Dialog>
  );
}
