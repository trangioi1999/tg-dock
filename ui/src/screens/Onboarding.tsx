// First-run guide, a popup over Home: Jira → GitLab → local repos → LinearB & agent → ready.
// Each step saves its settings, sends a typed token once and checks the connection before moving on.

import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, asUiError, type TokenSource } from "../api";
import type { AgentDetect } from "../bindings/AgentDetect";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import { openExternal } from "../components/common";
import { Segmented } from "../components/layout";
import { Glyph } from "../components/sprite";
import { splitItems } from "../lib/settingsDraft";
import { loadSettings, navigate, patchSettings, settings, toast } from "../store";

const Folder = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="#5b8cff" aria-hidden="true">
    <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);
const Tick = ({ size = 10, color = "#fff", width = 4 }: { size?: number; color?: string; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={width} stroke-linecap="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
const Scan = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

const STEPS: { label: string; icon: (s: number) => ComponentChildren }[] = [
  { label: "Jira", icon: (s) => <Glyph name="jira" size={s} /> },
  { label: "GitLab", icon: (s) => <Glyph name="lab" size={s} /> },
  { label: "Local repos", icon: (s) => <Folder size={s - 2} /> },
  { label: "LinearB & agent", icon: (s) => <Glyph name="bot" size={s} /> },
  { label: "Ready", icon: (s) => <Glyph name="rocket" size={s} /> },
];

export function Onboarding() {
  const view = settings.value;
  const [step, setStep] = useState(0);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const c = view?.config;

  // Step fields, seeded from the config so reopening the guide shows what is set.
  const [deployment, setDeployment] = useState<"cloud" | "server">("cloud");
  const [jiraUrl, setJiraUrl] = useState("");
  const [email, setEmail] = useState("");
  const [jiraToken, setJiraToken] = useState("");
  const [gitlabUrl, setGitlabUrl] = useState("");
  const [gitlabToken, setGitlabToken] = useState("");
  const [groups, setGroups] = useState<string[]>([]);
  const [groupText, setGroupText] = useState("");
  const [bot, setBot] = useState("");
  const [agent, setAgent] = useState<"claude" | "kiro">("claude");
  const [model, setModel] = useState("");
  const [found, setFound] = useState<RepoCandidate[] | null>(null);
  const [scannedDir, setScannedDir] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [agents, setAgents] = useState<AgentDetect | null>(null);
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!c || seeded) return;
    setDeployment(c.jira.deployment);
    setJiraUrl(c.jira.baseUrl);
    setEmail(c.jira.email);
    setGitlabUrl(c.gitlab.baseUrl);
    setGroups(c.gitlab.groupIds);
    setBot(c.review.linearbBot);
    setAgent(c.agent.default);
    setModel(c.agent.claude.model);
    setSeeded(true);
  }, [c, seeded]);

  useEffect(() => {
    if (step === 3 && !agents) api.agentDetect().then(setAgents, () => undefined);
    setStatus(null);
    setError(null);
  }, [step]);

  const close = () => navigate("home");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (next: number) => {
    setDone((d) => new Set(d).add(step));
    setStep(next);
  };
  const fail = (message: string) => (setError(message), setBusy(false));
  const cloud = deployment === "cloud";

  const stepPatch = (): { patch: Record<string, unknown>; token: { source: TokenSource; value: string } | null; target: ConnectionCheck["target"] } | null => {
    if (step === 0) return { patch: { "jira.deployment": deployment, "jira.baseUrl": jiraUrl.trim(), ...(cloud ? { "jira.email": email.trim() } : {}) }, token: { source: "jira", value: jiraToken }, target: "jira" };
    if (step === 1) return { patch: { "gitlab.baseUrl": gitlabUrl.trim(), "gitlab.groupIds": [...groups, ...splitItems(groupText)] }, token: { source: "gitlab", value: gitlabToken }, target: "gitlab" };
    return null;
  };

  /** Save the step's fields, send a typed token, check its target. Returns the check. */
  const saveAndCheck = async (): Promise<ConnectionCheck | null> => {
    const s = stepPatch();
    if (!s) return null;
    setBusy(true);
    setError(null);
    setStatus(null);
    const result = await patchSettings(s.patch);
    if (result.errors.length) return (fail(result.errors.join(" ")), null);
    try {
      if (s.token?.value.trim()) {
        await api.tokenSet(s.token.source, s.token.value.trim());
        if (s.token.source === "jira") setJiraToken("");
        else setGitlabToken("");
      }
      await loadSettings();
      const check = (await api.connectionTest()).find((x) => x.target === s.target);
      setBusy(false);
      if (!check?.ok) return (setError(check?.message ?? "Couldn't connect"), null);
      setStatus(`${check.message || "Connected"} · ${check.elapsedMs} ms`);
      return check;
    } catch (e) {
      return (fail(asUiError(e).message), null);
    }
  };

  const importTaskPilot = async () => {
    setBusy(true);
    try {
      const r = await api.importTaskpilot();
      await loadSettings();
      setSeeded(false);
      if (r.imported.length) setImported(`Found TaskPilot settings${r.files[0] ? ` in ${r.files[0]}` : ""}: filled ${r.imported.length} fields. Tokens still need to be added.`);
      else if (!r.errors.length) toast("No TaskPilot settings found on this machine", "info");
      if (r.errors.length) toast(r.errors.join(" "), "error", 8000);
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
    setBusy(false);
  };

  const scan = async () => {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      setBusy(true);
      const list = await api.reposScan(dir);
      setScannedDir(dir);
      setFound(list);
      setPicked(new Set(list.filter((x) => x.project && (x.known || list.length <= 5)).map((x) => x.path)));
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const saveRepos = async () => {
    const chosen = (found ?? []).filter((x) => picked.has(x.path) && x.project).map((x) => ({ path: x.path, project: x.project! }));
    if (chosen.length) {
      setBusy(true);
      const existing = c?.repos ?? [];
      const merged = [...existing, ...chosen.filter((x) => !existing.some((e) => e.path === x.path))];
      const r = await api.reposSet(merged);
      setBusy(false);
      if (r.errors.length) return setError(r.errors.join(" "));
      await loadSettings();
    }
    go(3);
  };

  const saveAgent = async () => {
    setBusy(true);
    const r = await patchSettings({ "review.linearbBot": bot.trim() || "linearb-bot", "agent.default": agent, ...(model ? { "agent.claude.model": model } : {}) });
    setBusy(false);
    if (r.errors.length) return setError(r.errors.join(" "));
    go(4);
  };

  const next = async () => {
    if (step <= 1) {
      if (await saveAndCheck()) go(step + 1);
    } else if (step === 2) await saveRepos();
    else if (step === 3) await saveAgent();
    else close();
  };

  const canNext = step === 0 ? !!jiraUrl.trim() : step === 1 ? !!gitlabUrl.trim() : true;
  const repos = c?.repos ?? [];
  const host = (u: string | undefined) => (u ? u.replace(/^https?:\/\//, "").replace(/\/$/, "") : "");

  return (
    <div class="ob" role="presentation" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="ob-card" role="dialog" aria-modal="true" aria-labelledby="ob-title">
        <div class="ob-h">
          <img src="/logo.svg" alt="" width={32} height={32} />
          <div>
            <b id="ob-title">Set up TG Dock</b>
            <small>About 3 minutes. You can change everything later in Settings.</small>
          </div>
          <span class="grow" />
          <button class="btn ghost sm" onClick={close}>
            {step === 4 ? "Close" : "Skip for now"}
          </button>
        </div>

        <div class="ob-flow">
          {STEPS.map((s, i) => {
            const isDone = done.has(i) && i !== step;
            return (
              <Fragment key={s.label}>
                {i > 0 && <i class={`ob-edge ${i - 1 === step ? "cur" : i - 1 < step && done.has(i - 1) ? "done" : ""}`} />}
                <button class={`ob-step ${i === step ? "on" : isDone ? "done" : ""}`} aria-current={i === step ? "step" : undefined} disabled={busy} onClick={() => setStep(i)}>
                  <span class="ob-node">
                    <svg class="ants" aria-hidden="true">
                      <rect />
                    </svg>
                    {s.icon(24)}
                    <span class="ok">
                      <Tick />
                    </span>
                  </span>
                  <span class="lb">{s.label}</span>
                  <span class="st">{i === step ? "Now" : isDone ? "Done" : "Next"}</span>
                </button>
              </Fragment>
            );
          })}
        </div>

        <div class="ob-body">
          {step === 0 && (
            <section class="ob-page">
              <div class="ob-ttl">
                <h1>
                  <Glyph name="jira" size={28} />
                  Connect Jira
                </h1>
                <button class="btn ghost sm" disabled={busy} onClick={importTaskPilot}>
                  <Scan />
                  Scan this machine
                </button>
              </div>
              <p>Pulls your tasks, the hours you logged and the active sprint. Nothing is written back unless you click.</p>
              {imported && (
                <div class="ob-found">
                  <Tick size={14} color="#12b76a" width={3} />
                  {imported}
                </div>
              )}
              <div class="ob-r">
                <div class="field">
                  <label>Jira type</label>
                  <Segmented
                    label="Jira type"
                    value={deployment}
                    onChange={setDeployment}
                    options={[
                      { id: "cloud", label: "Cloud" },
                      { id: "server", label: "Server / DC" },
                    ]}
                  />
                </div>
                <div class="field">
                  <label for="o1">Base URL</label>
                  <input id="o1" class="input" value={jiraUrl} placeholder="https://your-company.atlassian.net" onInput={(e) => setJiraUrl(e.currentTarget.value)} />
                </div>
              </div>
              <div class="two">
                {cloud && (
                  <div class="field">
                    <label for="o2">Atlassian login email</label>
                    <input id="o2" class="input" value={email} placeholder="you@company.com" onInput={(e) => setEmail(e.currentTarget.value)} />
                  </div>
                )}
                <div class="field">
                  <label for="o3">{cloud ? "API token" : "Personal access token"}</label>
                  <input
                    id="o3"
                    class="input"
                    type="password"
                    autoComplete="off"
                    value={jiraToken}
                    placeholder={view?.hasToken.jira ? "Saved, leave empty to keep" : "Paste a token"}
                    onInput={(e) => setJiraToken(e.currentTarget.value)}
                  />
                  <small>
                    Stored in Keychain, never in a file
                    {cloud && (
                      <>
                        {" "}
                        <button class="link-btn accent" style={{ fontSize: "inherit" }} onClick={() => openExternal("https://id.atlassian.com/manage-profile/security/api-tokens")}>
                          Create one
                        </button>
                      </>
                    )}
                  </small>
                </div>
              </div>
            </section>
          )}

          {step === 1 && (
            <section class="ob-page">
              <div class="ob-ttl">
                <h1>
                  <Glyph name="lab" size={28} />
                  Connect GitLab
                </h1>
                <button class="btn ghost sm" disabled={busy} onClick={importTaskPilot}>
                  <Scan />
                  Scan this machine
                </button>
              </div>
              <p>
                For merge requests, pipelines, LinearB comments and deploy tags. The token needs the <span class="code">api</span> scope to create tags and run jobs.
              </p>
              {imported && (
                <div class="ob-found">
                  <Tick size={14} color="#12b76a" width={3} />
                  {imported}
                </div>
              )}
              <div class="two">
                <div class="field">
                  <label for="o4">Base URL</label>
                  <input id="o4" class="input" value={gitlabUrl} placeholder="https://gitlab.com" onInput={(e) => setGitlabUrl(e.currentTarget.value)} />
                </div>
                <div class="field">
                  <label for="o5">Personal access token</label>
                  <input
                    id="o5"
                    class="input"
                    type="password"
                    autoComplete="off"
                    value={gitlabToken}
                    placeholder={view?.hasToken.gitlab ? "Saved, leave empty to keep" : "Paste a token"}
                    onInput={(e) => setGitlabToken(e.currentTarget.value)}
                  />
                </div>
              </div>
              <div class="field">
                <label for="o6">Groups with repos</label>
                <div class="chips">
                  {groups.map((g) => (
                    <span key={g} class="chip-x">
                      {g}
                      <button aria-label={`Remove ${g}`} onClick={() => setGroups(groups.filter((x) => x !== g))}>
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    id="o6"
                    placeholder="Add group…"
                    value={groupText}
                    onInput={(e) => setGroupText(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        setGroups([...groups, ...splitItems(groupText).filter((x) => !groups.includes(x))]);
                        setGroupText("");
                      } else if (e.key === "Backspace" && !groupText && groups.length) setGroups(groups.slice(0, -1));
                    }}
                  />
                </div>
                <small>Used to find branches and MRs by Jira key. You can add these later.</small>
              </div>
            </section>
          )}

          {step === 2 && (
            <section class="ob-page">
              <h1>
                <Folder size={28} />
                Find your local repos
              </h1>
              <p>
                So "Open in IDE" lands in the right folder and the agent can work in a separate worktree.
                {scannedDir && (
                  <>
                    {" "}
                    We scanned <span class="code">{scannedDir}</span>:
                  </>
                )}
              </p>
              {found &&
                (found.length === 0 ? (
                  <p class="time" style={{ margin: 0 }}>
                    No git repos found (up to 3 levels deep)
                  </p>
                ) : (
                  <div class="repo-pick">
                    {found.map((x) => (
                      <label key={x.path} style={x.project ? undefined : { opacity: 0.55 }}>
                        <input
                          type="checkbox"
                          disabled={!x.project}
                          checked={picked.has(x.path)}
                          onChange={(e) => {
                            const n = new Set(picked);
                            e.currentTarget.checked ? n.add(x.path) : n.delete(x.path);
                            setPicked(n);
                          }}
                        />
                        <span class="p">{x.path}</span>
                        {x.project ? <span class="code">{x.project}</span> : <span class="time">no GitLab project</span>}
                      </label>
                    ))}
                  </div>
                ))}
              {repos.length > 0 && (
                <span class="time">
                  {repos.length} {repos.length === 1 ? "repo is" : "repos are"} already linked
                </span>
              )}
              <div>
                <button class="btn ghost sm" disabled={busy} onClick={scan}>
                  {busy ? "Scanning…" : found ? "Scan another folder…" : "Choose a folder to scan…"}
                </button>
              </div>
            </section>
          )}

          {step === 3 && (
            <section class="ob-page">
              <h1>
                <Glyph name="bot" size={28} />
                LinearB and AI agent
              </h1>
              <p>Comments from the LinearB bot show on the Review LinearB screen, and an agent can fix them for you.</p>
              <div class="field">
                <label for="o7">LinearB bot account on GitLab</label>
                <input id="o7" class="input" value={bot} placeholder="linearb-bot" onInput={(e) => setBot(e.currentTarget.value)} />
              </div>
              <div class="field">
                <label>Agents found on this machine</label>
                <div class="repo-pick">
                  {(["claude", "kiro"] as const).map((k) => {
                    const p = agents?.[k];
                    const ok = !!p?.path && !p.error;
                    return (
                      <label key={k}>
                        <input type="radio" name="oba" checked={agent === k} onChange={() => setAgent(k)} />
                        <span class="p">{k === "claude" ? "Claude Code" : "Kiro"}</span>
                        {!p ? <span class="time">Checking…</span> : <span class={`pill ${ok ? "green" : "amber"}`}>{ok ? `Found${p.version ? `, ${p.version}` : ""}` : "Not found"}</span>}
                      </label>
                    );
                  })}
                </div>
                <small>No agent is fine too: every other screen works without one</small>
              </div>
              {agent === "claude" && (c?.agent.claude.models.length ?? 0) > 0 && (
                <div class="field">
                  <label for="o8">Model (Claude Code)</label>
                  <select id="o8" class="input" style={{ width: "200px" }} value={model} onChange={(e) => setModel(e.currentTarget.value)}>
                    {c!.agent.claude.models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </div>
              )}
            </section>
          )}

          {step === 4 && (
            <section class="ob-page">
              <h1>
                <Tick size={28} color="#12b76a" width={2.6} />
                You're all set
              </h1>
              <p>Here's what TG Dock will keep an eye on for you.</p>
              <ul class="ob-check">
                <ReadyRow ok={!!c?.jira.baseUrl && !!view?.hasToken.jira} name="Jira" detail={host(c?.jira.baseUrl) || "not set"} />
                <ReadyRow
                  ok={!!c?.gitlab.baseUrl && !!view?.hasToken.gitlab}
                  name="GitLab"
                  detail={c?.gitlab.baseUrl ? `${host(c.gitlab.baseUrl)}${c.gitlab.groupIds.length ? `, ${c.gitlab.groupIds.length} ${c.gitlab.groupIds.length === 1 ? "group" : "groups"}` : ""}` : "not set"}
                />
                <ReadyRow ok={repos.length > 0} name="Local repos" detail={repos.length ? `${repos.length} linked` : "none yet"} />
                <ReadyRow ok={!!agents && (agents[c?.agent.default ?? "claude"].path ?? "") !== ""} name="Agent" detail={c ? `${c.agent.default === "claude" ? `Claude Code, ${c.agent.claude.model}` : "Kiro"}` : ""} />
              </ul>
            </section>
          )}
        </div>

        <div class="ob-foot">
          {step > 0 && (
            <button class="btn ghost sm" disabled={busy} onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          {error ? (
            <span class="ob-status" role="alert" style={{ color: "#b42318" }}>
              <span class="dot" style={{ background: "var(--red)" }} />
              {error}
            </span>
          ) : (
            status && (
              <span class="ob-status">
                <span class="dot" />
                {status}
              </span>
            )
          )}
          <span class="grow" />
          <span class="time">
            Step {step + 1} of {STEPS.length}
          </span>
          {step <= 1 && (
            <button class="btn ghost sm" disabled={busy || !canNext} onClick={() => void saveAndCheck()}>
              {busy ? "Testing…" : "Test connection"}
            </button>
          )}
          {step >= 1 && step <= 3 && (
            <button class="btn ghost sm" disabled={busy} onClick={() => go(step + 1)}>
              Skip
            </button>
          )}
          <button class="btn sm" disabled={busy || !canNext} onClick={next}>
            {step === 4 ? "Open TG Dock" : step === 2 && found && picked.size ? `Add ${picked.size} and continue` : "Save and continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReadyRow({ ok, name, detail }: { ok: boolean; name: string; detail: string }) {
  return (
    <li>
      {ok ? (
        <Tick size={18} color="#12b76a" width={2.6} />
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f79009" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
          <path d="M12 7v6M12 17h.01" />
        </svg>
      )}
      <b>{name}</b>
      <small>{detail}</small>
    </li>
  );
}
