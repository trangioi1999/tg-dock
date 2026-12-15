// Settings: a section list on the left and one panel at a time. The config is a draft saved with
// the save bar (only changed keys); tokens are saved at once to the keychain. Connection test,
// local repos, agent detection and worktree cleanup live in their sections.

import { signal } from "@preact/signals";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, asUiError, type TokenSource } from "../api";
import type { AgentDetect } from "../bindings/AgentDetect";
import type { AgentProbe } from "../bindings/AgentProbe";
import type { AppInfo } from "../bindings/AppInfo";
import type { BoardOption } from "../bindings/BoardOption";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { DeployComponentConfig } from "../bindings/DeployComponentConfig";
import type { DeployPreset } from "../bindings/DeployPreset";
import type { ProjectOption } from "../bindings/ProjectOption";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import type { RepoLink } from "../bindings/RepoLink";
import type { RepoStatus } from "../bindings/RepoStatus";
import type { SettingsView } from "../bindings/SettingsView";
import type { SourceCheck } from "../bindings/SourceCheck";
import type { WeekdayId } from "../bindings/WeekdayId";
import type { WorktreeUsage } from "../bindings/WorktreeUsage";
import { Skeleton } from "../components/common";
import { UPDATER_ON, UpdateStatusLine } from "../components/Update";
import { ConfirmDialog, Dialog, me, Page, Segmented } from "../components/layout";
import { CompIcon } from "../components/CompIcon";
import { PickTools, RepoComponentTable, useRepoComponents } from "../components/RepoComponents";
import { Glyph } from "../components/sprite";
import { clockTime } from "../lib/format";
import { componentFor, prefixLabel, sharedPrefix, SWATCHES, uniqueProjects } from "../lib/setup";
import { changedKeys, formatBytes, patchOf, splitItems, splitPhrases, tabOf, toDraft, type Draft, type DraftKey, type SettingsTab } from "../lib/settingsDraft";
import { setShowDock, setSideCollapsed, showDock, sideCollapsed } from "../prefs";
import { setUiScale, uiScale, UI_SCALES, type UiScale } from "../scale";
import { seenStatuses } from "../lib/readyForTest";
import { board, loadSettings, navigate, patchSettings, settings, toast } from "../store";

/** Old section names used by `goSettings` callers. */
const TAB_ALIAS: Record<string, SettingsTab> = { connect: "jira", review: "linearb", jira: "jira", gitlab: "gitlab" };

// Kept while the app is open, so leaving the screen does not lose unsaved edits.
const draft = signal<Draft | null>(null);
const fieldErrors = signal<Record<string, string>>({});
const checks = signal<ConnectionCheck[] | null>(null);
const testing = signal(false);
const savedAt = signal<string | null>(null);

const SECTIONS: SettingsTab[] = ["jira", "gitlab", "linearb", "repos", "sprint", "deploy", "agent", "quick", "notify", "system"];

function initialTab(): SettingsTab {
  const asked = sessionStorage.getItem("tg-dock.settingsTab");
  sessionStorage.removeItem("tg-dock.settingsTab");
  if (!asked) return "jira";
  return TAB_ALIAS[asked] ?? (SECTIONS.includes(asked as SettingsTab) ? (asked as SettingsTab) : "jira");
}

async function testConnection() {
  testing.value = true;
  try {
    checks.value = await api.connectionTest();
  } catch (e) {
    toast(asUiError(e).message, "error");
  } finally {
    testing.value = false;
  }
}

const checkOf = (target: ConnectionCheck["target"]) => checks.value?.find((c) => c.target === target);

// ---------- icons ----------

const FolderIcon = ({ size = 16, color = "#5b8cff" }: { size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
    <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);
const TermIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#7a5af8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5 8l4 4-4 4M12 17h7" />
  </svg>
);
const BoltIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="#f79009" aria-hidden="true">
    <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
  </svg>
);
const ShareIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#12b76a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </svg>
);
const BellIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#e5372b" stroke-width="2.2" aria-hidden="true">
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4" />
  </svg>
);
const LockIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#12b76a" stroke-width="2.2" aria-hidden="true">
    <rect x="4" y="10" width="16" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
);
const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

const META: Record<SettingsTab, { label: string; bg: string; icon: (s: number) => ComponentChildren; group?: string; title: string; sub: string }> = {
  jira: { label: "Jira", bg: "var(--blue-soft)", icon: (s) => <Glyph name="jira" size={s} />, group: "Connections", title: "Jira", sub: "Pulls your tasks, worklogs and sprints" },
  gitlab: { label: "Git host", bg: "var(--orange-soft)", icon: (s) => <Glyph name="lab" size={s} />, title: "Git host", sub: "Pick where your code lives: GitLab or GitHub. TG Dock works with one git host at a time." },
  linearb: { label: "LinearB", bg: "var(--violet-soft)", icon: (s) => <Glyph name="bot" size={s} />, title: "LinearB", sub: "Automated review comments on your MRs" },
  repos: { label: "Local repos", bg: "#eef1f6", icon: (s) => <FolderIcon size={s} />, group: "Work", title: "Local repos", sub: "Tell TG Dock where each GitLab project lives on your machine" },
  sprint: { label: "Sprint & FTE", bg: "var(--blue-soft)", icon: (s) => <Glyph name="chart" size={s} />, title: "Sprint & FTE", sub: "How hours and daily FTE are counted" },
  deploy: { label: "Deploy", bg: "var(--green-soft)", icon: (s) => <Glyph name="rocket" size={s} />, title: "Deploy", sub: "Components that get tags, and quick picks" },
  agent: { label: "AI agent", bg: "var(--violet-soft)", icon: (s) => <TermIcon size={s} />, title: "AI agent", sub: "Agent used to fix LinearB comments" },
  quick: { label: "Quick setup", bg: "var(--amber-soft)", icon: (s) => <BoltIcon size={s} />, group: "App", title: "Quick setup", sub: "Reuse a config you already have, or export yours so a teammate starts with the same setup. Tokens are never in the file." },
  notify: { label: "Notifications", bg: "var(--red-soft)", icon: (s) => <BellIcon size={s} />, title: "Notifications", sub: "Desktop alerts when something needs you" },
  system: { label: "System", bg: "#e6f7f4", icon: (s) => <Glyph name="gear" size={s} />, title: "System", sub: "Appearance, interface size, background running and refresh" },
};

/** Saves the draft if it differs from the saved config. `errorKey`: the first field GitLab/Jira or validation refused. */
async function saveDraft(): Promise<{ ok: boolean; errorKey?: string }> {
  const view = settings.value;
  const d = draft.value;
  if (!view || !d || changedKeys(view.config, d).length === 0) return { ok: true };
  const before = d;
  const result = await patchSettings(patchOf(view.config, d));
  const saved = settings.value;
  if (saved) {
    // Keep what the user typed for keys that were refused, so it can be fixed.
    const next = toDraft(saved.config);
    for (const key of Object.keys(result.fieldErrors)) if (key in next) next[key as DraftKey] = before[key as DraftKey];
    draft.value = next;
  }
  fieldErrors.value = result.fieldErrors as Record<string, string>;
  const failed = Object.keys(result.fieldErrors).length;
  const other = result.errors.filter((m) => !Object.values(result.fieldErrors).includes(m));
  if (other.length) toast(other.join(" "), "error", 8000);
  else if (failed) toast(`Saved, ${failed} ${failed === 1 ? "field is" : "fields are"} not valid yet`, "error");
  else {
    toast("Settings saved", "ok");
    savedAt.value = clockTime(new Date().toISOString());
  }
  return { ok: !failed && !other.length, errorKey: failed ? Object.keys(result.fieldErrors)[0] : undefined };
}

export function Settings() {
  const view = settings.value;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!view) void loadSettings();
  }, []);
  if (view && !draft.value) draft.value = toDraft(view.config);
  const d = draft.value;
  const changed = view && d ? changedKeys(view.config, d) : [];
  const errorTabs = new Set(Object.keys(fieldErrors.value).map(tabOf));

  const save = async () => {
    setSaving(true);
    const result = await saveDraft();
    setSaving(false);
    if (result.errorKey) setTab(tabOf(result.errorKey));
    return result.ok;
  };
  // Leaving a section saves it, so the bar never follows you around. A refused field keeps
  // you on its section with the error shown.
  const go = async (id: SettingsTab) => {
    if (id === tab || saving) return;
    if (changed.length && !(await save())) return;
    setTab(id);
  };
  // Leaving Settings saves too.
  useEffect(() => () => void saveDraft(), []);
  const discard = () => {
    if (!view) return;
    draft.value = toDraft(view.config);
    fieldErrors.value = {};
    toast("Changes discarded", "info");
  };

  return (
    <Page
      title="Settings"
      sub="Tokens live in Keychain / Credential Manager, never in a file"
      right={<span class="time">{changed.length ? `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}` : savedAt.value ? `Saved at ${savedAt.value}` : "All changes saved"}</span>}
    >
      {!view || !d ? (
        <Skeleton label="Loading settings" />
      ) : (
        <div class="set-layout">
          <nav class="set-nav enter" aria-label="Settings sections">
            {SECTIONS.map((id) => {
              const m = META[id];
              return (
                <Fragment key={id}>
                  {m.group && <div class="sn-group">{m.group}</div>}
                  <button class={`sn ${tab === id ? "on" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => void go(id)}>
                    <span class="ico" style={{ background: m.bg }}>
                      {m.icon(16)}
                    </span>
                    {m.label}
                    <NavState id={id} view={view} error={errorTabs.has(id)} changed={changed.some((k) => tabOf(k) === id)} />
                  </button>
                </Fragment>
              );
            })}
          </nav>
          <div>
            <section class="set-panel enter" key={tab}>
              <PanelHead id={tab} view={view} />
              <Panel tab={tab} view={view} d={d} />
            </section>
          </div>
        </div>
      )}
      {changed.length > 0 && (
        <div class="savebar" role="status">
          <span class="sb-dot" />
          <b>Unsaved changes</b>
          <span class="time">
            {changed.length} {changed.length === 1 ? "change" : "changes"}
          </span>
          <span class="grow" />
          <button class="btn ghost sm" onClick={discard}>
            Discard
          </button>
          <button class="btn sm" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      )}
    </Page>
  );
}

function NavState({ id, view, error, changed }: { id: SettingsTab; view: SettingsView; error: boolean; changed: boolean }) {
  if (error) return <span class="state warn">Check</span>;
  if (changed) return <span class="state warn">Edited</span>;
  if (id === "jira" && view.hasToken.jira && view.config.jira.baseUrl) return <span class="state ok">Connected</span>;
  if (id === "gitlab") {
    const host = view.config.gitHost;
    return view.hasToken[host] ? <span class="state ok">{host === "github" ? "GitHub" : "GitLab"}</span> : <span class="state warn">No token</span>;
  }
  if (id === "jira" && !view.hasToken.jira) return <span class="state warn">No token</span>;
  return null;
}

function PanelHead({ id, view }: { id: SettingsTab; view: SettingsView }) {
  const m = META[id];
  const target = id === "jira" ? "jira" : id === "gitlab" ? view.config.gitHost : id === "sprint" ? "board" : undefined;
  const c = target ? checkOf(target) : undefined;
  return (
    <div class="panel-h">
      <span class="ci" style={{ background: m.bg }}>
        {m.icon(22)}
      </span>
      <div>
        <h2>{m.title}</h2>
        <p>{m.sub}</p>
      </div>
      <span class="grow" />
      {c ? (
        <span class="ok-badge" style={c.ok ? undefined : { color: "#b42318" }} title={c.message}>
          <span class="dot" style={c.ok ? undefined : { background: "var(--red)" }} />
          {c.ok ? `${c.message || "Connected"} · ${c.elapsedMs} ms` : c.message}
        </span>
      ) : (
        id === "gitlab" &&
        view.config.gitHost === "gitlab" &&
        view.hasToken.gitlab &&
        me().username && (
          <span class="ok-badge">
            <span class="dot" />
            Signed in as @{me().username}
          </span>
        )
      )}
      {target && (target !== "board" || view.config.sprint.boardId !== null) && (
        <button class="btn ghost sm" disabled={testing.value} onClick={testConnection}>
          {testing.value ? "Testing…" : "Test"}
        </button>
      )}
      {id === "repos" && <ReposActions />}
    </div>
  );
}

function Panel({ tab, view, d }: { tab: SettingsTab; view: SettingsView; d: Draft }) {
  switch (tab) {
    case "jira":
      return <JiraPanel view={view} d={d} />;
    case "gitlab":
      return <GitHostPanel view={view} d={d} />;
    case "linearb":
      return (
        <div class="card">
          <Field label="LinearB bot account on GitLab" k="review.linearbBot" id="f-bot" hint="Comments from this account show on the Review LinearB screen">
            <TextInput k="review.linearbBot" d={d} id="f-bot" placeholder="linearb-bot" />
          </Field>
        </div>
      );
    case "repos":
      return <ReposPanel view={view} d={d} />;
    case "sprint":
      return <SprintPanel d={d} />;
    case "deploy":
      return <DeployPanel d={d} />;
    case "agent":
      return <AgentPanel view={view} d={d} />;
    case "quick":
      return <QuickPanel />;
    case "notify":
      return (
        <div class="card">
          <Toggle k="notify.mrReviewNew" d={d} label="New MR needs your review or is assigned to you" />
          <Toggle k="notify.mrActivity" d={d} label="Someone approves or comments on your MR" />
          <Toggle k="notify.linearbNew" d={d} label="New LinearB comment on your MR" />
          <Toggle k="notify.agentDone" d={d} label="Agent finished" />
          <Toggle k="notify.tagPipelineFailed" d={d} label="Deploy pipeline failed" />
          <Toggle k="notify.tagPipelineManual" d={d} label="Deploy pipeline waits for you to run the next step" />
          <Toggle k="notify.tagPipelineSuccess" d={d} label="Deploy pipeline finished" />
        </div>
      );
    case "system":
      return <SystemPanel view={view} d={d} />;
  }
}

// ---------- shared ----------

function set(key: DraftKey, value: unknown) {
  if (!draft.value) return;
  draft.value = { ...draft.value, [key]: value };
  if (fieldErrors.value[key]) {
    const { [key]: _, ...rest } = fieldErrors.value;
    fieldErrors.value = rest;
  }
}

function Field(props: { label: string; k?: DraftKey; hint?: ComponentChildren; children: ComponentChildren; id?: string; style?: Record<string, string> }) {
  const error = props.k ? fieldErrors.value[props.k] : undefined;
  return (
    <div class="field" style={props.style}>
      <label for={props.id}>{props.label}</label>
      {props.children}
      {error ? (
        <small role="alert" style={{ color: "#b42318" }}>
          {error}
        </small>
      ) : (
        props.hint && <small>{props.hint}</small>
      )}
    </div>
  );
}

const invalid = (k: DraftKey) => (fieldErrors.value[k] ? { borderColor: "var(--red)" } : undefined);

function TextInput(props: { k: DraftKey; d: Draft; id: string; placeholder?: string; mono?: boolean }) {
  return (
    <input
      id={props.id}
      class="input"
      style={{ ...(props.mono ? { fontFamily: "var(--mono)", fontSize: "13px" } : {}), ...invalid(props.k) }}
      value={String(props.d[props.k] ?? "")}
      placeholder={props.placeholder}
      onInput={(e) => set(props.k, e.currentTarget.value)}
      spellcheck={false}
    />
  );
}

function NumberInput(props: { k: DraftKey; d: Draft; id: string; min?: number; max?: number; step?: number; nullable?: boolean; width?: string }) {
  const v = props.d[props.k];
  return (
    <input
      id={props.id}
      class="input"
      style={{ width: props.width ?? "120px", ...invalid(props.k) }}
      type="number"
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      value={v === null || v === undefined ? "" : String(v)}
      onInput={(e) => {
        const raw = e.currentTarget.value.trim();
        set(props.k, raw === "" ? (props.nullable ? null : raw) : Number(raw));
      }}
    />
  );
}

function Toggle(props: { k: DraftKey; d: Draft; label: string; hint?: string }) {
  return (
    <label class="sw">
      <span class="t">
        <b>{props.label}</b>
        {props.hint && <small>{props.hint}</small>}
      </span>
      <input type="checkbox" checked={!!props.d[props.k]} onChange={(e) => set(props.k, e.currentTarget.checked)} />
    </label>
  );
}

/** Removable chips with an inline input; Enter or comma adds. */
/** `bad`: items GitLab could not read, by item, with the reason: shown in red. */
function Chips(props: { k: DraftKey; d: Draft; placeholder: string; label: string; bad?: Record<string, string>; phrases?: boolean }) {
  const items = (props.d[props.k] as string[] | undefined) ?? [];
  const [text, setText] = useState("");
  const commit = () => {
    // Phrases ("Ready for test") keep their spaces and compare ignoring case.
    const has = (x: string) => (props.phrases ? items.some((i) => i.toLowerCase() === x.toLowerCase()) : items.includes(x));
    const extra = (props.phrases ? splitPhrases(text) : splitItems(text)).filter((x) => !has(x));
    if (extra.length) set(props.k, [...items, ...extra]);
    setText("");
  };
  return (
    <div class="chips" style={invalid(props.k)}>
      {items.map((item) => (
        <span key={item} class={`chip-x ${props.bad?.[item] ? "bad" : ""}`} title={props.bad?.[item]}>
          {props.bad?.[item] && <span aria-label="Can't be read">⚠</span>}
          {item}
          <button aria-label={`Remove ${item}`} onClick={() => set(props.k, items.filter((x) => x !== item))}>
            ×
          </button>
        </span>
      ))}
      <input
        placeholder={props.placeholder}
        aria-label={props.label}
        value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          } else if (e.key === "Backspace" && !text && items.length) set(props.k, items.slice(0, -1));
        }}
        onBlur={commit}
      />
    </div>
  );
}

/** Why the red chips can't be read, one line each (their × removes them). */
function BadSources({ bad }: { bad: Record<string, string> }) {
  const ids = Object.keys(bad);
  if (!ids.length) return null;
  return (
    <div class="bad-sources">
      {ids.map((id) => (
        <small key={id}>{bad[id]}</small>
      ))}
      <small>TG Dock skips these until they are fixed or removed.</small>
    </div>
  );
}

// ---------- Jira / GitLab ----------

function JiraPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const cloud = d["jira.deployment"] !== "server";
  return (
    <>
      <div class="card">
        <div style={{ marginBottom: "16px" }}>
          <Segmented
            label="Jira type"
            value={cloud ? "cloud" : "server"}
            onChange={(v) => set("jira.deployment", v)}
            options={[
              { id: "cloud", label: "Cloud" },
              { id: "server", label: "Server / Data Center" },
            ]}
          />
        </div>
        <div class="two">
          <Field label="Base URL" k="jira.baseUrl" id="f-jurl">
            <TextInput k="jira.baseUrl" d={d} id="f-jurl" placeholder="https://your-company.atlassian.net" />
          </Field>
          {cloud && (
            <Field label="Login email" k="jira.email" id="f-email" hint="Cloud only">
              <TextInput k="jira.email" d={d} id="f-email" placeholder="you@company.com" />
            </Field>
          )}
        </div>
        <TokenRow source="jira" label={cloud ? "API token" : "Personal access token"} has={view.hasToken.jira} />
      </div>
      <div class="card">
        <h3 style={{ margin: "0 0 14px", fontSize: "15px", fontWeight: 600 }}>Which tasks</h3>
        <Field label="JQL" k="jira.jql" id="f-jql" hint="Default: your tasks in the open sprints — assignee = currentUser() AND sprint IN openSprints() ORDER BY status DESC, updated DESC">
          <textarea id="f-jql" class="input" style={invalid("jira.jql")} rows={2} value={String(d["jira.jql"] ?? "")} onInput={(e) => set("jira.jql", e.currentTarget.value)} spellcheck={false} />
        </Field>
        <Field label="Max tasks" k="jira.maxResults" id="f-max" style={{ marginTop: "14px" }}>
          <NumberInput k="jira.maxResults" d={d} id="f-max" min={1} max={1000} width="160px" />
        </Field>
      </div>
      <ReadyStatuses d={d} />
    </>
  );
}

/** Which Jira statuses mean "ready for test"; the sprint's own statuses are offered as suggestions. */
function ReadyStatuses({ d }: { d: Draft }) {
  const chosen = (d["jira.readyForTestStatuses"] as string[] | undefined) ?? [];
  const suggestions = seenStatuses(board.value?.sprint.data?.issues ?? []).filter((s) => !chosen.some((c) => c.toLowerCase() === s.toLowerCase()));
  return (
    <div class="card">
      <h3 style={{ margin: "0 0 14px", fontSize: "15px", fontWeight: 600 }}>Ready for test</h3>
      <Field label="Statuses" k="jira.readyForTestStatuses" hint="Tasks of the active sprint in these statuses show in Tasks › Ready for test. Separate with commas.">
        <Chips k="jira.readyForTestStatuses" d={d} placeholder="Add status…" label="Add status" phrases />
      </Field>
      {suggestions.length > 0 && (
        <div class="tags" style={{ marginTop: "10px" }} aria-label="Statuses in this sprint">
          <span class="time">In this sprint:</span>
          {suggestions.map((s) => (
            <button key={s} class="pill grey" title={`Add “${s}”`} onClick={() => set("jira.readyForTestStatuses", [...chosen, s])}>
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const HOSTS = [
  { id: "gitlab", title: "GitLab", sub: "Merge requests, pipelines, deploy tags and LinearB" },
  { id: "github", title: "GitHub", sub: "Pull requests, reviews and checks" },
] as const;

/** Git host: one of GitLab or GitHub, and only the chosen host's fields. */
function GitHostPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const host = d.gitHost === "github" ? "github" : "gitlab";
  return (
    <>
      <div class="card">
        <div class="repo-pick uses host-pick" role="radiogroup" aria-label="Git host">
          {HOSTS.map((h) => (
            <label key={h.id}>
              <input type="radio" name="git-host" checked={host === h.id} onChange={() => set("gitHost", h.id)} />
              <span class="p">
                <b>{h.title}</b>
                <br />
                <small class="time">{h.sub}</small>
              </span>
            </label>
          ))}
        </div>
        <p class="time" style={{ margin: "10px 0 0" }}>
          Switching host keeps your local repos and Jira. The other host's settings and token stay saved but are not used until you switch back.
        </p>
      </div>
      {host === "github" ? <GithubPanel view={view} d={d} /> : <GitlabPanel view={view} d={d} />}
    </>
  );
}

function GithubPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const chosen = (d["github.repos"] as string[]) ?? [];
  // Local repos whose project reads as owner/repo: the ones that can be GitHub repos.
  const local = uniqueProjects(((d.repos as RepoLink[]) ?? []).map((r) => r.project).filter((p) => /^[^/]+\/[^/]+$/.test(p)));
  return (
    <>
      <div class="card">
        <Field label="Host" k="github.baseUrl" id="f-ghurl" hint="https://github.com, or your company's GitHub Enterprise host">
          <TextInput k="github.baseUrl" d={d} id="f-ghurl" placeholder="https://github.com" />
        </Field>
        <TokenRow source="github" label="GitHub token" note="pull requests read and write" has={view.hasToken.github} />
      </div>
      <div class="card">
        <h3 style={{ margin: "0 0 14px", fontSize: "15px", fontWeight: 600 }}>Where to look</h3>
        <Field label="Repos" k="github.repos" hint="As owner/repo. Leave empty to see every pull request you are part of.">
          <Chips k="github.repos" d={d} placeholder="Add owner/repo…" label="Add repo" />
          {local.length > 0 && (
            <button
              class="link-btn accent"
              style={{ marginTop: "8px", fontSize: "13px" }}
              disabled={local.every((p) => chosen.includes(p))}
              onClick={() => set("github.repos", uniqueProjects([...chosen, ...local]))}
            >
              Add all {local.length} repos from Local repos
            </button>
          )}
        </Field>
        <div style={{ marginTop: "12px" }}>
          <Toggle k="github.includeDrafts" d={d} label="Show draft pull requests" hint="Drafts are left out of To review and Reviewed by default" />
        </div>
      </div>
    </>
  );
}

function GitlabPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const [picking, setPicking] = useState(false);
  const watched = (d["gitlab.projectIds"] as string[]) ?? [];
  const groups = (d["gitlab.groupIds"] as string[]) ?? [];
  const repoProjects = uniqueProjects(((d.repos as RepoLink[]) ?? []).map((r) => r.project));
  // Ask GitLab whether each group and project can be read; the ones that can't turn red.
  const [checks, setChecks] = useState<SourceCheck[]>([]);
  const canCheck = view.hasToken.gitlab && !!view.config.gitlab.baseUrl;
  const checkKey = `${groups.join("\n")}|${watched.join("\n")}`;
  useEffect(() => {
    if (!canCheck || (!groups.length && !watched.length)) return setChecks([]);
    let live = true;
    const t = setTimeout(() => {
      api.gitlabCheckSources(groups, watched).then(
        (r) => live && setChecks(r),
        () => live && setChecks([]),
      );
    }, 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [checkKey, canCheck]);
  const badOf = (group: boolean) => Object.fromEntries(checks.filter((c) => c.group === group && c.error).map((c) => [c.id, c.error!.message]));
  const badGroups = badOf(true);
  const badProjects = badOf(false);
  return (
    <>
      <div class="card">
        <Field label="Base URL" k="gitlab.baseUrl" id="f-gurl">
          <TextInput k="gitlab.baseUrl" d={d} id="f-gurl" placeholder="https://gitlab.com" />
        </Field>
        <TokenRow source="gitlab" label="Personal token" note="api scope" has={view.hasToken.gitlab} />
      </div>
      <div class="card">
        <h3 style={{ margin: "0 0 14px", fontSize: "15px", fontWeight: 600 }}>Where to look</h3>
        <Field label="Groups with repos" k="gitlab.groupIds" hint="Branches and MRs are found by Jira key in these groups, e.g. bb or bb/platform">
          <Chips k="gitlab.groupIds" d={d} placeholder="Add group…" label="Add group" bad={badGroups} />
          <BadSources bad={badGroups} />
        </Field>
        <Field label="Projects to watch pipelines" k="gitlab.projectIds" style={{ marginTop: "16px" }}>
          <div class="mfield">
            <Chips k="gitlab.projectIds" d={d} placeholder="Add project…" label="Add project" bad={badProjects} />
            <button class="btn ghost sm" onClick={() => setPicking(true)}>
              <SearchIcon />
              Browse…
            </button>
          </div>
          <BadSources bad={badProjects} />
          {repoProjects.length > 0 && (
            <button
              class="link-btn accent"
              style={{ marginTop: "8px", fontSize: "13px" }}
              disabled={repoProjects.every((p) => watched.includes(p))}
              onClick={() => set("gitlab.projectIds", uniqueProjects([...watched, ...repoProjects]))}
            >
              Add all {repoProjects.length} projects from Local repos
            </button>
          )}
        </Field>
        <Field label="CRs: look back (days)" k="gitlab.crHistoryDays" id="f-crdays" style={{ marginTop: "16px" }} hint="MRs older than this are not read for CRs. 90 days (3 months) suits most teams; more days load slower.">
          <NumberInput k="gitlab.crHistoryDays" d={d} id="f-crdays" min={7} max={365} width="160px" />
        </Field>
      </div>
      {picking && (
        <ProjectPicker
          title="Projects to watch"
          multi
          chosen={(d["gitlab.projectIds"] as string[]) ?? []}
          groups={(d["gitlab.groupIds"] as string[]) ?? []}
          onApply={(list) => set("gitlab.projectIds", list)}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

function TokenRow({ source, label, note, has }: { source: TokenSource; label: string; note?: string; has: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const saveToken = async () => {
    setBusy(true);
    try {
      await api.tokenSet(source, value.trim());
      await loadSettings();
      toast(`${label} saved`, "ok");
      setOpen(false);
      setValue("");
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const clearToken = async () => {
    try {
      await api.tokenClear(source);
      await loadSettings();
      toast(`${label} removed`, "ok");
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
    setConfirmClear(false);
  };
  return (
    <div class="token" style={{ marginTop: "16px", background: has ? undefined : "var(--amber-soft)" }}>
      <LockIcon />
      <span style={{ flex: 1 }}>
        <b>{label}</b> <span style={{ color: has ? "#05603a" : "#93370d" }}>{has ? `saved in Keychain${note ? `, ${note}` : ""}` : "not set yet"}</span>
      </span>
      <button class="btn ghost sm" onClick={() => setOpen(true)}>
        {has ? "Change token…" : "Add token…"}
      </button>
      {has && (
        <button class="link-btn" style={{ color: "#b42318" }} onClick={() => setConfirmClear(true)}>
          Remove
        </button>
      )}
      {open && (
        <Dialog
          title={`${has ? "Change" : "Add"} ${label}`}
          size="sm"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button class="btn ghost sm" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button class="btn sm" disabled={!value.trim() || busy} onClick={saveToken}>
                Save token
              </button>
            </>
          }
        >
          <input
            class="input"
            style={{ fontFamily: "var(--mono)" }}
            type="password"
            autoComplete="off"
            placeholder="Paste the token here"
            aria-label={label}
            value={value}
            onInput={(e) => setValue(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && value.trim() && saveToken()}
          />
          <p class="muted" style={{ margin: 0, fontSize: "13px" }}>
            The token is stored only in Keychain / Credential Manager, never in the config file or logs, and the interface can't read it back.
          </p>
        </Dialog>
      )}
      {confirmClear && (
        <ConfirmDialog
          title={`Remove ${label}?`}
          body={`Screens that use ${source === "jira" ? "Jira" : source === "github" ? "GitHub" : "GitLab"} stop loading until you add a new token.`}
          action="Remove"
          danger
          onConfirm={clearToken}
          onClose={() => setConfirmClear(false)}
        />
      )}
    </div>
  );
}

/** Pick projects from the configured groups; `multi` keeps checkboxes, otherwise one click picks. */
/** `usedBy`: components already on a project, by project path. Such a project can still be picked: one repo may hold several components, each with its own tag prefix. */
function ProjectPicker(props: { title: string; multi?: boolean; chosen: string[]; groups: string[]; usedBy?: Record<string, string[]>; onApply: (list: string[]) => void; onClose: () => void }) {
  const [items, setItems] = useState<ProjectOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState(props.chosen);
  const load = async () => {
    setError(null);
    setItems(null);
    try {
      setItems(await api.gitlabProjects(props.groups));
    } catch (e) {
      setError(asUiError(e).message);
    }
  };
  useEffect(() => void load(), []);
  const shown = (items ?? []).filter((p) => `${p.path} ${p.name}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Dialog
      title={props.title}
      size="wide"
      onClose={props.onClose}
      footer={
        props.multi ? (
          <>
            <span class="time">{chosen.length} selected</span>
            <span class="grow" />
            <button class="btn ghost sm" onClick={props.onClose}>
              Cancel
            </button>
            <button
              class="btn sm"
              onClick={() => {
                props.onApply(chosen);
                props.onClose();
              }}
            >
              Apply
            </button>
          </>
        ) : undefined
      }
    >
      <div class="pk-tools">
        <label class="search">
          <SearchIcon />
          <input placeholder="Filter" aria-label="Filter" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
        </label>
        <button class="btn ghost sm" onClick={load}>
          Reload
        </button>
      </div>
      {props.groups.length === 0 && <span class="time">No groups set: showing projects you are a member of</span>}
      {error ? (
        <p style={{ color: "#b42318", margin: 0 }}>{error}</p>
      ) : (
        <div class={`pk-list ${items ? "" : "loading"}`}>
          {!items && <label>Loading projects…</label>}
          {items && shown.length === 0 && <label>No projects match</label>}
          {shown.map((p) => (
            <label key={p.path}>
              <input
                type={props.multi ? "checkbox" : "radio"}
                name="pk"
                checked={chosen.includes(p.path)}
                onChange={(e) => {
                  if (!props.multi) {
                    props.onApply([p.path]);
                    props.onClose();
                    return;
                  }
                  setChosen(e.currentTarget.checked ? [...chosen, p.path] : chosen.filter((x) => x !== p.path));
                }}
              />
              <span class="p">
                <b>{p.path}</b>
                <small>{props.usedBy?.[p.path]?.length ? `Already: ${props.usedBy[p.path].join(", ")}. Pick it again for another component` : p.name}</small>
              </span>
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// ---------- Local repos ----------

const REPO_STATE = {
  ok: { text: "Linked", cls: "green" },
  missing: { text: "Folder missing", cls: "amber" },
  not_git: { text: "Not a git repo", cls: "amber" },
  mismatch: { text: "Origin is another project", cls: "red" },
} as const;

const repoUi = signal<{ found: RepoCandidate[] | null; scanning: boolean }>({ found: null, scanning: false });

function addRepos(links: RepoLink[]) {
  const repos = ((draft.value?.repos as RepoLink[]) ?? []).slice();
  for (const l of links) if (!repos.some((r) => r.path === l.path)) repos.push(l);
  set("repos", repos);
}

async function chooseFolder(project?: string) {
  try {
    const dir = await api.pickFolder();
    if (!dir) return;
    const list = await api.reposScan(dir);
    const top = list.find((c) => c.path === dir) ?? (list.length === 1 ? list[0] : undefined);
    if (project) addRepos([{ path: dir, project }]);
    else if (top?.project) addRepos([{ path: top.path, project: top.project }]);
    else toast("Couldn't read this folder's origin. Add it with its GitLab project below.", "info");
  } catch (e) {
    toast(asUiError(e).message, "error");
  }
}

function ReposActions() {
  const scan = async () => {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      repoUi.value = { found: null, scanning: true };
      repoUi.value = { found: await api.reposScan(dir), scanning: false };
    } catch (e) {
      repoUi.value = { found: null, scanning: false };
      toast(asUiError(e).message, "error");
    }
  };
  return (
    <>
      <button class="btn ghost sm" disabled={repoUi.value.scanning} onClick={scan}>
        {repoUi.value.scanning ? "Scanning…" : "Scan folder…"}
      </button>
      <button class="btn sm" onClick={() => chooseFolder()}>
        Add repo
      </button>
    </>
  );
}

function ReposPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const repos = (d.repos as RepoLink[]) ?? [];
  const [statuses, setStatuses] = useState<RepoStatus[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [path, setPath] = useState("");
  const [project, setProject] = useState("");
  const found = repoUi.value.found;

  useEffect(() => {
    api.reposStatus().then(setStatuses, () => setStatuses([]));
  }, [view.config.repos]);
  useEffect(() => {
    if (found) setPicked(new Set(found.filter((c) => c.known && c.project && !repos.some((r) => r.path === c.path)).map((c) => c.path)));
  }, [found]);

  // Projects TG Dock knows about that have no folder yet.
  const known = new Set([...view.config.gitlab.projectIds, ...view.config.deploy.components.map((c) => c.project)]);
  const unlinked = [...known].filter((p) => p && !repos.some((r) => r.project.toLowerCase() === p.toLowerCase()));
  const statusOf = (r: RepoLink) => statuses?.find((s) => s.path === r.path && s.project === r.project);

  return (
    <>
      <div class="explain">
        <div>
          <FolderIcon size={20} />
          <b>Open in IDE</b>
          <small>"Open in IDE" on a task or MR opens the right folder on the right branch</small>
        </div>
        <div>
          <Glyph name="bot" size={20} />
          <b>Agent fixes code</b>
          <small>The agent works in a worktree split from this repo, never in the folder you're editing</small>
        </div>
        <div>
          <Glyph name="branch" size={20} />
          <b>Knows the project</b>
          <small>Each folder's origin is checked against its GitLab project</small>
        </div>
      </div>
      {fieldErrors.value.repos && <p style={{ color: "#b42318", margin: 0 }}>{fieldErrors.value.repos}</p>}
      <div class="card" style={{ padding: 0, overflow: "hidden" }}>
        <table class="t">
          <thead>
            <tr>
              <th style={{ paddingLeft: "20px" }}>GitLab project</th>
              <th>Local folder</th>
              <th />
              <th />
            </tr>
          </thead>
          <tbody>
            {repos.map((r) => {
              const saved = view.config.repos.some((x) => x.path === r.path && x.project === r.project);
              const st = statusOf(r);
              return (
                <tr key={r.path}>
                  <td style={{ paddingLeft: "20px" }}>
                    <span class="code" style={{ color: "var(--ink)" }}>
                      {r.project}
                    </span>
                  </td>
                  <td>
                    <span class="code">{r.path}</span>
                  </td>
                  <td class="r">
                    {!saved ? (
                      <span class="pill blue">Not saved</span>
                    ) : st ? (
                      <span class={`pill ${REPO_STATE[st.state].cls}`} title={st.actual ? `origin: ${st.actual}` : undefined}>
                        {REPO_STATE[st.state].text}
                      </span>
                    ) : null}
                  </td>
                  <td class="r" style={{ paddingRight: "20px" }}>
                    <div class="row-acts">
                      <button class="ibtn del" aria-label={`Remove ${r.path}`} title="Remove" onClick={() => set("repos", repos.filter((x) => x.path !== r.path))}>
                        <TrashIcon />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {unlinked.map((p) => (
              <tr key={p}>
                <td style={{ paddingLeft: "20px" }}>
                  <span class="code" style={{ color: "var(--ink)" }}>
                    {p}
                  </span>
                </td>
                <td>
                  <span style={{ color: "var(--muted)" }}>not set</span>
                </td>
                <td />
                <td class="r" style={{ paddingRight: "20px" }}>
                  <button class="btn ghost sm" onClick={() => chooseFolder(p)}>
                    Choose folder…
                  </button>
                </td>
              </tr>
            ))}
            {repos.length === 0 && unlinked.length === 0 && (
              <tr>
                <td colSpan={4} style={{ padding: "20px", color: "var(--muted)" }}>
                  No repos yet. Add a repo folder or scan a folder with many repos.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="two" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr) auto", alignItems: "end" }}>
          <div class="field">
            <label for="r-path">Folder</label>
            <input id="r-path" class="input" style={{ fontFamily: "var(--mono)", fontSize: "13px" }} placeholder="~/code/payment-service" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
          </div>
          <div class="field">
            <label for="r-proj">GitLab project</label>
            <input id="r-proj" class="input" style={{ fontFamily: "var(--mono)", fontSize: "13px" }} placeholder="bb/payment-service" value={project} onInput={(e) => setProject(e.currentTarget.value)} />
          </div>
          <button
            class="btn ghost sm"
            style={{ height: "40px" }}
            disabled={!path.trim() || !project.trim()}
            onClick={() => {
              addRepos([{ path: path.trim(), project: project.trim() }]);
              setPath("");
              setProject("");
            }}
          >
            Add
          </button>
        </div>
      </div>
      <div class="card">
        <Field label="Worktree folder" k="review.worktreeRoot" id="f-wt" hint="Where worktrees are created for Open in IDE and agent fixes">
          <TextInput k="review.worktreeRoot" d={d} id="f-wt" placeholder="~/.tg-dock/worktrees" mono />
        </Field>
        <Worktrees />
      </div>
      {found && (
        <Dialog
          title={`Found ${found.length} ${found.length === 1 ? "repo" : "repos"}`}
          onClose={() => (repoUi.value = { found: null, scanning: false })}
          footer={
            <>
              <span class="time">{picked.size} selected</span>
              <span class="grow" />
              <button class="btn ghost sm" onClick={() => (repoUi.value = { found: null, scanning: false })}>
                Cancel
              </button>
              <button
                class="btn sm"
                disabled={picked.size === 0}
                onClick={() => {
                  addRepos(found.filter((c) => picked.has(c.path) && c.project).map((c) => ({ path: c.path, project: c.project! })));
                  repoUi.value = { found: null, scanning: false };
                }}
              >
                Add {picked.size}
              </button>
            </>
          }
        >
          {found.length === 0 ? (
            <p class="muted" style={{ margin: 0 }}>
              No git repos found (up to 3 levels deep).
            </p>
          ) : (
            <>
            <PickTools
              total={found.filter((c) => c.project).length}
              picked={picked.size}
              onAll={() => setPicked(new Set(found.filter((c) => c.project).map((c) => c.path)))}
              onNone={() => setPicked(new Set())}
            />
            <div class="pk-list">
              {found.map((c) => (
                <label key={c.path} style={c.project ? undefined : { opacity: 0.55 }}>
                  <input
                    type="checkbox"
                    disabled={!c.project}
                    checked={picked.has(c.path)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      e.currentTarget.checked ? next.add(c.path) : next.delete(c.path);
                      setPicked(next);
                    }}
                  />
                  <span class="p">
                    <b>{c.path}</b>
                    <small>{c.project ?? "no origin"}</small>
                  </span>
                  {c.known ? <span class="pill green">Known project</span> : c.project && <span class="pill grey">Other project</span>}
                </label>
              ))}
            </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

function Worktrees() {
  const [usage, setUsage] = useState<WorktreeUsage | null>(null);
  const [confirm, setConfirm] = useState(false);
  const load = () => api.worktreesUsage().then(setUsage, () => setUsage(null));
  useEffect(() => void load(), []);
  const clean = async () => {
    setConfirm(false);
    try {
      const r = await api.worktreesClean();
      toast(`Removed ${r.removed} worktrees, freed ${formatBytes(r.freedBytes)}${r.kept ? `, kept ${r.kept} in use` : ""}${r.errors.length ? `, ${r.errors.length} errors` : ""}`, r.errors.length ? "error" : "ok", 6000);
      await load();
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", marginTop: "14px" }}>
      <span class="time" style={{ flex: 1 }}>
        {usage ? `${usage.count} worktrees, using ${formatBytes(usage.bytes)}` : "Checking worktrees…"}
      </span>
      <button class="btn ghost sm" disabled={!usage || usage.count === 0} onClick={() => setConfirm(true)}>
        Clean up…
      </button>
      {confirm && <ConfirmDialog title="Clean up worktrees?" body={`Deletes worktrees in ${usage?.root} that no run still uses. Unpushed changes in them are lost.`} action="Clean up" danger onConfirm={clean} onClose={() => setConfirm(false)} />}
    </div>
  );
}

// ---------- Sprint ----------

const WEEKDAYS: { id: WeekdayId; label: string }[] = [
  { id: "mon", label: "Mon" },
  { id: "tue", label: "Tue" },
  { id: "wed", label: "Wed" },
  { id: "thu", label: "Thu" },
  { id: "fri", label: "Fri" },
  { id: "sat", label: "Sat" },
  { id: "sun", label: "Sun" },
];

function SprintPanel({ d }: { d: Draft }) {
  const [boards, setBoards] = useState<BoardOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("");
  const days = (d["sprint.workDays"] as WeekdayId[]) ?? [];
  const loadBoards = async () => {
    setError(null);
    setBoards(null);
    try {
      setBoards(await api.jiraBoards());
    } catch (e) {
      setError(asUiError(e).message);
    }
  };
  useEffect(() => void loadBoards(), []);
  const boardId = d["sprint.boardId"] as number | null;
  const current = boards?.find((b) => b.id === boardId);
  const shown = (boards ?? []).filter((b) => `${b.name} ${b.id}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div class="card">
      <Field label="Jira board" k="sprint.boardId" hint={error ?? "A Scrum board with a running sprint"}>
        <div class="mfield">
          <div class="chips">
            {boardId !== null ? (
              <span class="chip-x">
                {current ? `${current.name} (${current.id})` : `Board ${boardId}`}
                <button aria-label="Clear board" onClick={() => set("sprint.boardId", null)}>
                  ×
                </button>
              </span>
            ) : (
              <span class="time" style={{ padding: "0 6px" }}>
                No board chosen
              </span>
            )}
          </div>
          <button class="btn ghost sm" onClick={() => setPicking(true)}>
            <SearchIcon />
            Browse…
          </button>
        </div>
      </Field>
      <div class="two" style={{ marginTop: "16px" }}>
        <Field label="Standard hours per day" k="sprint.hoursPerDay" id="f-hours">
          <NumberInput k="sprint.hoursPerDay" d={d} id="f-hours" min={0.5} max={24} step={0.5} />
        </Field>
        <Field label="Working days" k="sprint.workDays">
          <div class="days">
            {WEEKDAYS.map((w) => (
              <button
                key={w.id}
                class={days.includes(w.id) ? "on" : ""}
                aria-pressed={days.includes(w.id)}
                onClick={() => set("sprint.workDays", days.includes(w.id) ? days.filter((x) => x !== w.id) : WEEKDAYS.map((x) => x.id).filter((x) => x === w.id || days.includes(x)))}
              >
                {w.label}
              </button>
            ))}
          </div>
        </Field>
      </div>
      <p class="time" style={{ margin: "16px 0 0" }}>
        Daily FTE = tasks met ÷ tasks with logged hours. A task is met when it is in the running sprint (a subtask counts through its parent) and you pushed code mentioning its key that day, so GitLab is needed too.
      </p>
      {picking && (
        <Dialog title="Choose a Jira board" onClose={() => setPicking(false)}>
          <div class="pk-tools">
            <label class="search">
              <SearchIcon />
              <input placeholder="Filter" aria-label="Filter boards" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
            </label>
            <button class="btn ghost sm" onClick={loadBoards}>
              Reload
            </button>
          </div>
          {error ? (
            <p style={{ color: "#b42318", margin: 0 }}>{error}</p>
          ) : (
            <div class={`pk-list ${boards ? "" : "loading"}`}>
              {!boards && <label>Loading boards…</label>}
              {boards && shown.length === 0 && <label>No boards match</label>}
              {shown.map((b) => (
                <label key={b.id}>
                  <input
                    type="radio"
                    name="board"
                    checked={b.id === boardId}
                    onChange={() => {
                      set("sprint.boardId", b.id);
                      setPicking(false);
                    }}
                  />
                  <span class="p">
                    <b>{b.name}</b>
                    <small>
                      Board {b.id}
                      {b.type ? ` · ${b.type}` : ""}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

// ---------- Deploy ----------

const COMP_ICONS = ["box", "card", "shield", "database", "server", "cloud", "globe", "lock", "bolt"];

function DeployPanel({ d }: { d: Draft }) {
  const components = (d["deploy.components"] as DeployComponentConfig[]) ?? [];
  const presets = (d["deploy.presets"] as DeployPreset[]) ?? [];
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [fromRepos, setFromRepos] = useState(false);
  const repoProjects = uniqueProjects(((d.repos as RepoLink[]) ?? []).map((r) => r.project));
  const updatePreset = (i: number, patch: Partial<DeployPreset>) => set("deploy.presets", presets.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <>
      <div class="card">
        <Field label="Branches that get tags" k="deploy.branches">
          <Chips k="deploy.branches" d={d} placeholder="Add branch…" label="Add branch" />
        </Field>
      </div>
      <div class="card">
        <h3 style={{ margin: "0 0 4px", fontSize: "15px", fontWeight: 600 }}>Automation</h3>
        <p class="muted" style={{ margin: "0 0 14px", fontSize: "13px" }}>
          For pipelines TG Dock watches: tags you create here and jobs you run here. Each step is checked against GitLab first and you get a notification.
        </p>
        <Field label="Retry a failed job automatically (times, 0 = off)" k="deploy.autoRetry" id="f-auto-retry" hint="Up to 3. Jobs allowed to fail are left alone.">
          <NumberInput k="deploy.autoRetry" d={d} id="f-auto-retry" min={0} max={3} width="96px" />
        </Field>
        <Field label="Run these manual stages automatically" k="deploy.autoRunStages" style={{ marginTop: "16px" }} hint="Stage or job name, e.g. dev, uat or deploy-uat. When the pipeline reaches one of them, TG Dock presses run for you. Leave prod out unless you mean it.">
          <Chips k="deploy.autoRunStages" d={d} placeholder="Add stage…" label="Add stage" />
        </Field>
      </div>
      <div class="card" style={{ padding: 0, overflow: "hidden" }}>
        <table class="t">
          <thead>
            <tr>
              <th style={{ paddingLeft: "20px" }}>Component</th>
              <th>GitLab project</th>
              <th>Tag prefix</th>
              <th>Group</th>
              <th class="r" style={{ paddingRight: "20px" }}>
                <div class="row-acts" style={{ justifyContent: "flex-end" }}>
                  {repoProjects.length > 0 && (
                    <button class="btn ghost sm" onClick={() => setFromRepos(true)}>
                      From repos…
                    </button>
                  )}
                  <button class="btn sm" onClick={() => setEditing("new")}>
                    Add component
                  </button>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {components.map((c, i) => (
              <tr key={i}>
                <td style={{ paddingLeft: "20px" }}>
                  <span class="comp">
                    <CompIcon icon={c.icon} color={c.color} size={18} />
                    <b>{c.name || "(no name)"}</b>
                  </span>
                </td>
                <td>
                  <span class="code">{c.project}</span>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <span class="code" title={`Tags look like ${prefixLabel(c.tagPrefix)}`}>{c.tagPrefix || "(none)"}</span>
                </td>
                <td>{groupOf(c.project)}</td>
                <td class="r" style={{ paddingRight: "20px" }}>
                  <div class="row-acts">
                    <button class="ibtn edit" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => setEditing(i)}>
                      <PencilIcon />
                    </button>
                    <button class="ibtn del" aria-label={`Remove ${c.name}`} title="Remove" onClick={() => setRemoving(i)}>
                      <TrashIcon />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {components.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: "20px", color: "var(--muted)" }}>
                  No components yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {fieldErrors.value["deploy.components"] && <p style={{ color: "#b42318", margin: 0 }}>{fieldErrors.value["deploy.components"]}</p>}
      <div class="card">
        <h3 style={{ margin: "0 0 6px", fontSize: "15px", fontWeight: 600 }}>Quick picks</h3>
        <p class="time" style={{ margin: "0 0 14px" }}>
          Components you usually deploy together, e.g. "Payment" = payment + gateway + refund-worker. On Deploy, one click on the name ticks them all. You can also tick components there and press "+ Save selection".
        </p>
        {presets.length === 0 && (
          <p class="muted" style={{ margin: "0 0 8px", fontSize: "13px" }}>
            None yet. Groups and "Everything with new commits" are offered anyway.
          </p>
        )}
        {fieldErrors.value["deploy.presets"] && <p style={{ color: "#b42318" }}>{fieldErrors.value["deploy.presets"]}</p>}
        {presets.map((p, i) => (
          <div key={i} style={{ display: "flex", gap: "12px", alignItems: "center", padding: "10px 0", borderTop: i ? "1px solid var(--line)" : undefined }}>
            <input class="input" style={{ width: "180px" }} aria-label={`Quick pick ${i + 1} name`} value={p.name} placeholder="Payment" onInput={(e) => updatePreset(i, { name: e.currentTarget.value })} />
            <div class="filters" style={{ flex: 1 }}>
              {components
                .filter((c) => c.name)
                .map((c) => (
                  <button
                    key={c.name}
                    class={`chip-btn ${p.components.includes(c.name) ? "on" : ""}`}
                    aria-pressed={p.components.includes(c.name)}
                    onClick={() => updatePreset(i, { components: p.components.includes(c.name) ? p.components.filter((x) => x !== c.name) : [...p.components, c.name] })}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
            <button class="ibtn del" aria-label={`Remove quick pick ${p.name}`} title="Remove" onClick={() => set("deploy.presets", presets.filter((_, j) => j !== i))}>
              <TrashIcon />
            </button>
          </div>
        ))}
        <button class="btn ghost sm" style={{ marginTop: "8px" }} onClick={() => set("deploy.presets", [...presets, { name: "", components: [] }])}>
          Add quick pick
        </button>
      </div>
      {editing !== null && (
        <ComponentDialog
          initial={editing === "new" ? undefined : components[editing]}
          groups={(d["gitlab.groupIds"] as string[]) ?? []}
          others={components.filter((_, j) => j !== editing)}
          onClose={() => setEditing(null)}
          onSave={(list) => {
            set("deploy.components", editing === "new" ? [...components, ...list] : components.map((x, j) => (j === editing ? list[0] : x)));
            if (list.length > 1) toast(`Added ${list.length} components`, "ok");
            setEditing(null);
          }}
        />
      )}
      {fromRepos && (
        <FromReposDialog
          projects={repoProjects}
          existing={components}
          onClose={() => setFromRepos(false)}
          onAdd={(list) => {
            set("deploy.components", [...components, ...list]);
            toast(`Added ${list.length} ${list.length === 1 ? "component" : "components"}`, "ok");
            setFromRepos(false);
          }}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Remove ${components[removing]?.name || "this component"}?`}
          body="It disappears from Deploy once you save. Tags already on GitLab stay."
          action="Remove"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const name = components[removing]?.name;
            set("deploy.components", components.filter((_, j) => j !== removing));
            setRemoving(null);
            toast(`Removed ${name || "component"}`, "ok");
          }}
        />
      )}
    </>
  );
}

const PencilIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 20h4L19 9l-4-4L4 16z" />
  </svg>
);
const TrashIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </svg>
);

/** "bb/payment/payment-service" → "bb/payment": components are grouped by the project's parent group. */
function groupOf(project: string): string {
  const i = project.lastIndexOf("/");
  return i > 0 ? project.slice(0, i) : "—";
}

export { componentFor };

/** Components for the projects in Local repos, tag prefixes read from GitLab. */
function FromReposDialog({ projects, existing, onClose, onAdd }: { projects: string[]; existing: DeployComponentConfig[]; onClose: () => void; onAdd: (list: DeployComponentConfig[]) => void }) {
  const view = settings.value;
  const s = useRepoComponents(projects, existing, !!view?.hasToken.gitlab);
  return (
    <Dialog
      title="Components from local repos"
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={!s.chosen.length || s.clashes.size > 0} onClick={() => onAdd(s.chosen)}>
            Add {s.chosen.length || ""} {s.chosen.length === 1 ? "component" : "components"}
          </button>
        </>
      }
    >
      <p class="time" style={{ margin: 0 }}>
        Projects with version tags are ticked. The prefix is read from their newest tags; change any that differ.
      </p>
      <RepoComponentTable s={s} />
    </Dialog>
  );
}

function ComponentDialog({ initial, groups, others, onClose, onSave }: { initial?: DeployComponentConfig; groups: string[]; others: DeployComponentConfig[]; onClose: () => void; onSave: (list: DeployComponentConfig[]) => void }) {
  const taken = others.map((o) => o.name);
  const usedBy: Record<string, string[]> = {};
  for (const o of others) (usedBy[o.project] ??= []).push(o.name);
  const [c, setC] = useState<DeployComponentConfig>(initial ?? { name: "", project: "", tagPrefix: "", icon: null, color: "#1f6bff" });
  const [prefixTouched, setPrefixTouched] = useState(!!initial);
  const [picking, setPicking] = useState(false);
  // Projects picked in Browse…: their tags are read and each tag prefix becomes a row, so a repo
  // holding several components (host-v…, editor-v…) gives one row per component.
  const [batch, setBatch] = useState<string[] | null>(null);
  const rc = useRepoComponents(batch ?? [], others, !!settings.value?.hasToken.gitlab);
  const latest = board.value?.deploy.data?.components.find((x) => x.project === c.project && x.tagPrefix === c.tagPrefix)?.latestTag;
  // On a shared repo where every component tags "<name>-v", typing the name fills the prefix.
  const setName = (name: string) => {
    const follow = prefixTouched ? null : sharedPrefix(c.project.trim(), name.trim(), others);
    setC({ ...c, name, tagPrefix: follow ?? c.tagPrefix });
  };

  const dupe = (n: string) => !!n && taken.includes(n);
  // One repo may hold several components, but each needs its own tag prefix there: the same
  // project and prefix would read and create the very same tags. Names the component it clashes with.
  const clashOf = (r: DeployComponentConfig): string | null => {
    const key = (x: DeployComponentConfig) => `${x.project.trim()}\n${x.tagPrefix.trim()}`;
    if (!r.project.trim()) return null;
    const other = others.find((o) => key(o) === key(r));
    return other ? other.name || r.project.trim() : null;
  };
  // An empty tag prefix is fine: tags that are just "1.2.3".
  const valid = batch
    ? rc.chosen.length > 0 && rc.clashes.size === 0
    : !!c.name.trim() && !!c.project.trim() && !/\s/.test(c.tagPrefix.trim()) && !dupe(c.name.trim()) && !clashOf(c);
  const save = () => onSave(batch ? rc.chosen : [{ ...c, name: c.name.trim(), project: c.project.trim(), tagPrefix: c.tagPrefix.trim() }]);
  const addLabel = batch ? `Add ${rc.chosen.length || ""} ${rc.chosen.length === 1 ? "component" : "components"}` : "Add component";

  return (
    <Dialog
      title={initial ? `Edit ${initial.name}` : batch ? "Add components" : "Add component"}
      size={batch ? "wide" : undefined}
      onClose={onClose}
      footer={
        <>
          <span class="grow" />
          <button class="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button class="btn sm" disabled={!valid} onClick={save}>
            {initial ? "Save" : addLabel}
          </button>
        </>
      }
    >
      {batch ? (
        <>
          <p class="time" style={{ margin: 0 }}>
            Each tag prefix found in a repo's tags is a row: a repo with host-v1.2.0 and editor-v0.5.3 tags gives two components. Prefixes that are already a component are shown greyed.
          </p>
          <RepoComponentTable s={rc} />
          <button class="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setPicking(true)}>
            Choose projects…
          </button>
        </>
      ) : (
        <>
          <div class="field">
            <label for="cd-project">GitLab project</label>
            <div class="mfield">
              <input id="cd-project" class="input" style={{ flex: 1, fontFamily: "var(--mono)", fontSize: "13px" }} placeholder="bb/payment/payment-service" value={c.project} onInput={(e) => setC({ ...c, project: e.currentTarget.value })} />
              <button class="btn ghost sm" style={{ height: "40px" }} onClick={() => setPicking(true)}>
                Browse…
              </button>
            </div>
            <small>
              {usedBy[c.project.trim()]?.length
                ? `Already in this repo: ${usedBy[c.project.trim()].join(", ")}. Give this one its own tag prefix`
                : initial
                  ? "Tags are created on this project; components are grouped by its parent group"
                  : "Tick several projects in Browse… to add them all at once"}
            </small>
          </div>
          <div class="two">
            <div class="field">
              <label for="cd-name">Name</label>
              <input id="cd-name" class="input" placeholder="payment" value={c.name} onInput={(e) => setName(e.currentTarget.value)} />
              {dupe(c.name.trim()) && <small style={{ color: "#b42318" }}>Another component already has this name</small>}
            </div>
            <div class="field">
              <label for="cd-prefix">Tag prefix</label>
              <input
                id="cd-prefix"
                class="input"
                style={{ fontFamily: "var(--mono)", fontSize: "13px" }}
                placeholder="none: 1.2.3"
                value={c.tagPrefix}
                onInput={(e) => {
                  setPrefixTouched(true);
                  setC({ ...c, tagPrefix: e.currentTarget.value });
                }}
              />
              {clashOf(c) ? (
                <small style={{ color: "#b42318" }}>
                  {clashOf(c)} already uses {c.tagPrefix.trim() ? `prefix ${c.tagPrefix.trim()}` : "no prefix"} on this project. Pick another, e.g. {c.name.trim() || "name"}-v
                </small>
              ) : (
                <small>Empty: tags are just numbers, like 1.4.0. Set one if your tags look like payment-v1.4.0</small>
              )}
            </div>
          </div>
          <div class="two">
            <div class="field">
              <label>Colour</label>
              <div class="swatches">
                {SWATCHES.map(([hex, name]) => (
                  <button key={hex} class={c.color === hex ? "on" : ""} style={{ background: hex }} aria-label={name} aria-pressed={c.color === hex} onClick={() => setC({ ...c, color: hex })} />
                ))}
              </div>
            </div>
            <div class="field">
              <label>Icon</label>
              <div class="icon-pick" role="radiogroup" aria-label="Icon">
                {COMP_ICONS.map((i) => (
                  <button key={i} role="radio" aria-checked={(c.icon ?? "box") === i} aria-label={i} title={i} class={(c.icon ?? "box") === i ? "on" : ""} onClick={() => setC({ ...c, icon: i })}>
                    <CompIcon icon={i} color={c.color} size={18} />
                  </button>
                ))}
              </div>
            </div>
          </div>
          {latest && (
            <div class="preview-tag">
              <Glyph name="rocket" size={18} />
              <span>
                Latest tag found:{" "}
                <span class="code" style={{ color: "var(--ink)" }}>
                  {latest}
                </span>
              </span>
            </div>
          )}
        </>
      )}
      {picking && (
        <ProjectPicker
          title={initial ? "Choose a project" : "Choose projects"}
          multi={!initial}
          usedBy={usedBy}
          chosen={batch ?? (c.project ? [c.project] : [])}
          groups={groups}
          onApply={(list) => {
            if (initial) {
              const project = list[0] ?? c.project;
              setC({ ...c, project });
            } else {
              setBatch(list.length ? list : null);
            }
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </Dialog>
  );
}

// ---------- AI agent ----------

function AgentPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const [detected, setDetected] = useState<AgentDetect | null>(null);
  const [detecting, setDetecting] = useState(false);
  const detect = async () => {
    setDetecting(true);
    try {
      setDetected(await api.agentDetect());
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setDetecting(false);
    }
  };
  useEffect(() => void detect(), []);
  const models = view.config.agent.claude.models;
  const ready = [detected?.claude.path && !detected.claude.error && "Claude Code", detected?.kiro.path && !detected.kiro.error && "Kiro"].filter(Boolean);
  return (
    <>
      <div class="card">
        <div class="two">
          <Field label="Default agent" k="agent.default">
            <Segmented
              label="Default agent"
              value={String(d["agent.default"])}
              onChange={(v) => set("agent.default", v)}
              options={[
                { id: "claude", label: "Claude Code" },
                { id: "kiro", label: "Kiro" },
              ]}
            />
          </Field>
          <Field label="Model (Claude Code)" k="agent.claude.model" id="f-model">
            <select id="f-model" class="input" value={String(d["agent.claude.model"])} onChange={(e) => set("agent.claude.model", e.currentTarget.value)}>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Max run time (minutes)" k="agent.timeoutMinutes" id="f-timeout">
            <NumberInput k="agent.timeoutMinutes" d={d} id="f-timeout" min={1} max={120} />
          </Field>
          <Field label="Agents in parallel" k="agent.maxParallel">
            <Segmented label="Agents in parallel" value={String(d["agent.maxParallel"])} onChange={(v) => set("agent.maxParallel", Number(v))} options={["1", "2", "3"].map((n) => ({ id: n, label: n }))} />
          </Field>
        </div>
      </div>
      <div class="card">
        <div class="card-h">
          <h2 style={{ fontSize: "15px" }}>On this machine</h2>
          {detected && (
            <span class="ok-badge" style={ready.length ? undefined : { color: "#b54708" }}>
              <span class="dot" style={ready.length ? undefined : { background: "#f79009" }} />
              {ready.length ? `Found ${ready.join(" and ")}` : "No agent found"}
            </span>
          )}
          <button class="btn ghost sm" style={{ marginLeft: detected ? "8px" : "auto" }} disabled={detecting} onClick={detect}>
            {detecting ? "Checking…" : "Check again"}
          </button>
        </div>
        <ProbeRow name="Claude Code" probe={detected?.claude} />
        <ProbeRow name="Kiro" probe={detected?.kiro} />
        <p class="time" style={{ margin: "12px 0 0" }}>
          Agent commands can only be changed in the config file (<span class="code">agent.claude.command</span>, <span class="code">agent.kiro.command</span>), so the interface can't be used to run arbitrary commands.
        </p>
      </div>
    </>
  );
}

function ProbeRow({ name, probe }: { name: string; probe?: AgentProbe }) {
  const ok = probe?.path && !probe.error;
  return (
    <div class="row" style={{ margin: 0 }}>
      <span class="logo" style={{ background: "var(--violet-soft)" }}>
        <TermIcon size={18} />
      </span>
      <div class="txt">
        <b>
          {name} <span class="code muted">{probe?.command}</span>
        </b>
        <small>{!probe ? "Checking…" : probe.path ? `${probe.path}${probe.version ? ` · ${probe.version}` : ""}` : probe.error}</small>
        {probe?.path && probe.error && <small style={{ color: "#b42318" }}>{probe.error}</small>}
      </div>
      {probe && <span class={`pill ${ok ? "green" : "amber"}`}>{ok ? "Ready" : "Not usable"}</span>}
    </div>
  );
}

// ---------- Quick setup ----------

/** After an import: reload the settings and drop the old draft so the form shows the new values. */
async function afterImport(r: { imported: string[]; files: string[]; errors: string[] } | null, what: string) {
  if (!r) return;
  const view = await loadSettings();
  draft.value = toDraft(view.config);
  fieldErrors.value = {};
  if (r.imported.length) toast(`Imported ${what}${r.files[0] ? ` from ${r.files[0]}` : ""}. Tokens stay in Keychain / Credential Manager.`, "ok", 7000);
  else if (!r.errors.length) toast(`Nothing to import from ${what}`, "info");
  if (r.errors.length) toast(r.errors.join(" "), "error", 9000);
}

function QuickPanel() {
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast(asUiError(e).message, "error", 8000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="quick">
      <button class="act" disabled={busy} title="A TG Dock config: your backup, or one a teammate exported" onClick={() => run(async () => afterImport(await api.configImportFile(), "the file"))}>
        <FolderIcon size={26} color="#f79009" />
        Import from file…
      </button>
      <button
        class="act"
        disabled={busy}
        title="Save every setting to a file a teammate can import. Tokens and your Jira email are left out."
        onClick={() =>
          run(async () => {
            const path = await api.configExportFile();
            if (path) toast(`Saved ${path}. Tokens and your Jira email aren't in it: teammates add their own.`, "ok", 8000);
          })
        }
      >
        <ShareIcon size={26} />
        Export for teammates…
      </button>
      <button class="act" onClick={() => navigate("onboarding")}>
        <BoltIcon size={26} />
        Run first-run guide
      </button>
    </div>
  );
}

// ---------- System ----------

const SCALE_LABEL: Record<string, string> = { auto: "Auto", "0.85": "85%", "0.9": "90%", "1": "100%", "1.1": "110%", "1.25": "125%" };

function SystemPanel({ view, d }: { view: SettingsView; d: Draft }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => void api.appInfo().then(setInfo, () => undefined), []);
  return (
    <>
      <div class="card">
        <div class="two" style={{ marginBottom: "8px" }}>
          <Field label="Appearance" k="ui.theme" hint="Applies when you save">
            <Segmented
              label="Appearance"
              value={String(d["ui.theme"])}
              onChange={(v) => set("ui.theme", v)}
              options={[
                { id: "light", label: "Light" },
                { id: "dark", label: "Dark" },
                { id: "system", label: "System" },
              ]}
            />
          </Field>
          <Field label="Interface size" hint="Auto fits the window; applies right away">
            <Segmented<string> label="Interface size" value={String(uiScale.value)} onChange={(v) => setUiScale((v === "auto" ? "auto" : Number(v)) as UiScale)} options={UI_SCALES.map((s) => ({ id: String(s), label: SCALE_LABEL[String(s)] }))} />
          </Field>
        </div>
        <label class="sw" style={{ marginTop: "8px" }}>
          <span class="t">
            <b>Compact sidebar</b>
            <small>Show only the icons; names appear on hover. The button at the top of the sidebar does the same. Applies right away</small>
          </span>
          <input type="checkbox" checked={sideCollapsed.value} onChange={(e) => setSideCollapsed(e.currentTarget.checked)} />
        </label>
        <label class="sw">
          <span class="t">
            <b>Dock at the bottom</b>
            <small>The bar of screen icons at the bottom of the window. Every screen is in the sidebar too. Applies right away</small>
          </span>
          <input type="checkbox" checked={showDock.value} onChange={(e) => setShowDock(e.currentTarget.checked)} />
        </label>
        <Toggle k="system.tray" d={d} label="Menu bar icon" hint="Closing the window keeps the app running to refresh and notify" />
        <Toggle k="system.launchAtLogin" d={d} label="Launch at login" />
        {/* Auto update is off for now (UPDATER_ON). */}
        {UPDATER_ON && <Toggle k="system.autoUpdate" d={d} label="Check for updates automatically" hint="When TG Dock starts and every 6 hours. Nothing installs until you choose to" />}
        <div class="two" style={{ marginTop: "8px" }}>
          <Field label="Refresh MRs and LinearB every (minutes)" k="system.pollMinutes" id="f-poll">
            <NumberInput k="system.pollMinutes" d={d} id="f-poll" min={1} max={120} />
          </Field>
          <Field label="Keep data for (seconds)" k="cache.ttlSeconds" id="f-ttl" hint="After this, opening a screen reloads it">
            <NumberInput k="cache.ttlSeconds" d={d} id="f-ttl" min={0} max={86400} />
          </Field>
        </div>
      </div>
      <div class="card ver">
        <img src="/logo.svg" alt="" />
        <div>
          <b style={{ fontSize: "16px" }}>TG Dock</b>
          <br />
          <small style={{ color: "var(--muted)" }}>{info ? `Version ${info.version} · ${info.os}` : "Version …"}</small>
          {UPDATER_ON && <UpdateStatusLine />}
        </div>
        <span style={{ flex: 1 }} />
        <dl class="kv" style={{ gridTemplateColumns: "auto minmax(0, 1fr)", gap: "4px 12px", fontSize: "12px", maxWidth: "60%" }}>
          <dt>Config</dt>
          <dd class="code" style={{ overflowWrap: "anywhere" }}>
            {view.configPath}
          </dd>
          <dt>Log</dt>
          <dd class="code" style={{ overflowWrap: "anywhere" }}>
            {view.logPath}
          </dd>
        </dl>
      </div>
    </>
  );
}
