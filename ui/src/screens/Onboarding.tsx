// First-run guide, a popup over Home: your tools → local repos → GitLab → Jira → deploy → LinearB &
// agent → ready. "Your tools" trims the walk: Jira only (BA/BU) is just Jira → ready.
// Repos come first: their origins fill in GitLab (host, groups, projects to watch) and the deploy
// components, so a team with a hundred repos does not type each one. Each step saves its settings,
// sends a typed token once and checks the connection before moving on.

import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, asUiError, type TokenSource } from "../api";
import type { AgentDetect } from "../bindings/AgentDetect";
import type { BoardOption } from "../bindings/BoardOption";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import { openExternal } from "../components/common";
import { Segmented } from "../components/layout";
import { PickTools, RepoComponentTable, useRepoComponents } from "../components/RepoComponents";
import { Glyph } from "../components/sprite";
import { only } from "../lib/access";
import { splitItems, splitPhrases } from "../lib/settingsDraft";
import { afterImport, defaultPicks, guessHost, importLanding, flowFor, mergeFound, suggestGithub, suggestGitlab, uniqueProjects, type GitHostId, type StepId, type Uses } from "../lib/setup";
import { loadSettings, navigate, patchSettings, settings, setup, toast } from "../store";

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

const STEPS: Record<StepId, { label: string; icon: (s: number) => ComponentChildren }> = {
  uses: { label: "Your tools", icon: (s) => <Glyph name="gear" size={s} /> },
  repos: { label: "Local repos", icon: (s) => <Folder size={s - 2} /> },
  gitlab: { label: "Git host", icon: (s) => <Glyph name="lab" size={s} /> },
  jira: { label: "Jira", icon: (s) => <Glyph name="jira" size={s} /> },
  deploy: { label: "Deploy", icon: (s) => <Glyph name="rocket" size={s} /> },
  agent: { label: "LinearB & agent", icon: (s) => <Glyph name="bot" size={s} /> },
  ready: { label: "Ready", icon: (s) => <Tick size={s - 4} color="#12b76a" width={2.6} /> },
};
const [USES, REPOS, GITLAB, JIRA, DEPLOY, AGENT, READY] = ["uses", "repos", "gitlab", "jira", "deploy", "agent", "ready"] as const;
const USES_OPTIONS: { id: Uses; title: string; sub: string }[] = [
  { id: "both", title: "Jira and a git host", sub: "Developers: tasks, merge or pull requests, deploys and LinearB" },
  { id: "jira", title: "Jira only", sub: "BA, BU, PM: tasks, sprint, log work, releases and what is ready for test" },
  { id: "gitlab", title: "Git only", sub: "GitLab or GitHub: merge or pull requests, without Jira" },
];
/** Above this many projects, watching every pipeline is opt-in: each one is a request on every refresh. */
const WATCH_DEFAULT_MAX = 15;

export function Onboarding() {
  const view = settings.value;
  const [step, setStep] = useState<StepId>(USES);
  const [done, setDone] = useState<Set<StepId>>(new Set());
  // Reopening the guide picks the tools already set up.
  const [uses, setUses] = useState<Uses>(() => {
    const o = only(setup.value);
    return o === "git" ? "gitlab" : (o ?? "both");
  });
  // One git host: GitLab or GitHub. Picked from the config, else from the repos' origins.
  const [gitHost, setGitHost] = useState<GitHostId>(() => settings.value?.config.gitHost ?? "gitlab");
  const flow = flowFor(uses, gitHost);
  const at = Math.max(0, flow.indexOf(step));
  const nextOf = (s: StepId): StepId => flow[flow.indexOf(s) + 1] ?? READY;
  const prevOf = (s: StepId): StepId => flow[Math.max(0, flow.indexOf(s) - 1)];
  // Jira step, once connected: the board (for Sprint) and the "Ready for test" statuses.
  const [boards, setBoards] = useState<BoardOption[] | null>(null);
  const [boardId, setBoardId] = useState<number | null>(null);
  const [statusText, setStatusText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // A teammate's config was imported: the file it came from ("" when unknown). The note names the
  // tokens still to add, which depend on the tools picked, so it is worded at render time.
  const [importedFrom, setImportedFrom] = useState<string | null>(null);
  const gitName = gitHost === "github" ? "GitHub" : "GitLab";
  const tokensToAdd = uses === "jira" ? "Jira token" : uses === "gitlab" ? `${gitName} token` : `${gitName} and Jira tokens`;
  const imported = importedFrom === null ? null : `Imported the team config${importedFrom ? ` from ${importedFrom}` : ""}. Add your own ${tokensToAdd} to finish.`;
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
  const [githubUrl, setGithubUrl] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [githubRepos, setGithubRepos] = useState<string[]>([]);
  const [repoText, setRepoText] = useState("");
  const [hostGuessed, setHostGuessed] = useState(false);
  const [bot, setBot] = useState("");
  const [agent, setAgent] = useState<"claude" | "kiro">("claude");
  const [model, setModel] = useState("");
  const [found, setFound] = useState<RepoCandidate[] | null>(null);
  const [scannedDirs, setScannedDirs] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [repoFilter, setRepoFilter] = useState("");
  const [prefilled, setPrefilled] = useState(false);
  const [watch, setWatch] = useState<boolean | null>(null);
  const [deployOpened, setDeployOpened] = useState(false);
  const [agents, setAgents] = useState<AgentDetect | null>(null);
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!c || seeded) return;
    setDeployment(c.jira.deployment);
    setJiraUrl(c.jira.baseUrl);
    setEmail(c.jira.email);
    setGitlabUrl(c.gitlab.baseUrl);
    setGroups(c.gitlab.groupIds);
    setGitHost(c.gitHost);
    setGithubUrl(c.github.baseUrl);
    setGithubRepos(c.github.repos);
    setBot(c.review.linearbBot);
    setAgent(c.agent.default);
    setModel(c.agent.claude.model);
    setSeeded(true);
  }, [c, seeded]);

  // Projects of the repos picked in step 1; the ones already linked when the scan was skipped.
  const pickedRepos = (found ?? []).filter((x) => picked.has(x.path) && x.project);
  const projects = uniqueProjects(pickedRepos.length ? pickedRepos.map((x) => x.project!) : (c?.repos ?? []).map((r) => r.project));
  const watchOn = watch ?? projects.length <= WATCH_DEFAULT_MAX;
  const comps = useRepoComponents(projects, c?.deploy.components ?? [], deployOpened && !!view?.hasToken.gitlab && !!c?.gitlab.baseUrl);

  useEffect(() => {
    if (step === AGENT && !agents) api.agentDetect().then(setAgents, () => undefined);
    if (step === DEPLOY) setDeployOpened(true);
    // GitLab: fill what the repos' origins tell us, unless it is set already.
    if (step === GITLAB && pickedRepos.length) {
      // No git token yet: the host follows where most picked repos live.
      let hostNow = gitHost;
      if (!hostGuessed && !view?.hasToken.gitlab && !view?.hasToken.github) {
        hostNow = guessHost(pickedRepos) ?? gitHost;
        setGitHost(hostNow);
        setHostGuessed(true);
      }
      let filled = false;
      if (hostNow === "github") {
        const s = suggestGithub(pickedRepos);
        if (s.baseUrl && (!githubUrl.trim() || (githubUrl.trim() === "https://github.com" && s.baseUrl !== githubUrl.trim()))) (setGithubUrl(s.baseUrl), (filled = true));
        if (!githubRepos.length && s.repos.length) (setGithubRepos(s.repos), (filled = true));
      } else {
        const s = suggestGitlab(pickedRepos);
        if (!gitlabUrl.trim() && s.baseUrl) (setGitlabUrl(s.baseUrl), (filled = true));
        if (!groups.length && s.groups.length) (setGroups(s.groups), (filled = true));
      }
      setPrefilled(filled);
    }
    setStatus(null);
    setError(null);
  }, [step]);

  const close = () => navigate("home");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (next: StepId) => {
    setDone((d) => new Set(d).add(step));
    setStep(next);
  };
  const fail = (message: string) => (setError(message), setBusy(false));
  const cloud = deployment === "cloud";

  const stepPatch = (): { patch: Record<string, unknown>; token: { source: TokenSource; value: string } | null; target: ConnectionCheck["target"] } | null => {
    if (step === JIRA) return { patch: { "jira.deployment": deployment, "jira.baseUrl": jiraUrl.trim(), ...(cloud ? { "jira.email": email.trim() } : {}) }, token: { source: "jira", value: jiraToken }, target: "jira" };
    if (step === GITLAB && gitHost === "github") {
      return {
        patch: { gitHost: "github", "github.baseUrl": githubUrl.trim(), "github.repos": uniqueProjects([...githubRepos, ...splitItems(repoText)]) },
        token: { source: "github", value: githubToken },
        target: "github",
      };
    }
    if (step === GITLAB) {
      const watched = watchOn ? uniqueProjects([...(c?.gitlab.projectIds ?? []), ...projects]) : null;
      return {
        patch: { gitHost: "gitlab", "gitlab.baseUrl": gitlabUrl.trim(), "gitlab.groupIds": [...groups, ...splitItems(groupText)], ...(watched ? { "gitlab.projectIds": watched } : {}) },
        token: { source: "gitlab", value: gitlabToken },
        target: "gitlab",
      };
    }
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
        else if (s.token.source === "github") setGithubToken("");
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

  // A teammate's exported config fills everything but the tokens: go straight to the first token
  // step of the tools picked (on "which tools", once they've picked).
  const importShared = async () => {
    setBusy(true);
    try {
      const r = await api.configImportFile();
      if (r) {
        const fresh = await loadSettings();
        setSeeded(false);
        if (r.imported.length) {
          setImportedFrom(r.files[0] ?? "");
          const landing = importLanding(step, uses, fresh.hasToken, fresh.config.gitHost);
          if (landing !== USES) {
            setDone(new Set([USES, REPOS]));
            setStep(landing);
          }
        }
        if (r.errors.length) toast(r.errors.join(" "), "info", 9000);
      }
    } catch (e) {
      toast(asUiError(e).message, "error", 8000);
    }
    setBusy(false);
  };

  // Several folders can be scanned: results add up, earlier ticks stay.
  const scan = async () => {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      setBusy(true);
      const list = await api.reposScan(dir);
      const fresh = list.filter((x) => !(found ?? []).some((y) => y.path === x.path));
      setScannedDirs([...scannedDirs.filter((d) => d !== dir), dir]);
      setFound(mergeFound(found, list));
      setPicked(new Set([...picked, ...defaultPicks(fresh)]));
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
    go(GITLAB);
  };

  const saveDeploy = async () => {
    if (comps.chosen.length) {
      if (comps.clashes.size) return setError("Some component names are empty or used twice");
      setBusy(true);
      const r = await patchSettings({ "deploy.components": [...(c?.deploy.components ?? []), ...comps.chosen] });
      setBusy(false);
      if (r.errors.length) return setError(r.errors.join(" "));
    }
    go(AGENT);
  };

  const saveAgent = async () => {
    setBusy(true);
    const r = await patchSettings({ "review.linearbBot": bot.trim() || "linearb-bot", "agent.default": agent, ...(model ? { "agent.claude.model": model } : {}) });
    setBusy(false);
    if (r.errors.length) return setError(r.errors.join(" "));
    go(READY);
  };

  const saveJiraExtras = async () => {
    setBusy(true);
    const r = await patchSettings({ ...(boardId !== null ? { "sprint.boardId": boardId } : {}), "jira.readyForTestStatuses": splitPhrases(statusText) });
    setBusy(false);
    if (r.errors.length) return setError(r.errors.join(" "));
    go(nextOf(JIRA));
  };

  const next = async () => {
    if (step === USES) {
      if (importedFrom === null) return go(nextOf(USES));
      setDone(new Set([USES, REPOS]));
      return go(afterImport(uses, settings.value?.hasToken ?? { jira: false, gitlab: false }, gitHost));
    }
    else if (step === JIRA) {
      // First connect, then pick the board and the statuses on the same step.
      if (boards === null) {
        if (await saveAndCheck()) {
          const list = await api.jiraBoards().catch(() => [] as BoardOption[]);
          setBoards(list);
          setBoardId(c?.sprint.boardId ?? list.find((x) => x.type === "scrum")?.id ?? list[0]?.id ?? null);
          setStatusText((c?.jira.readyForTestStatuses ?? []).join(", "));
        }
      } else await saveJiraExtras();
    } else if (step === GITLAB) {
      if (await saveAndCheck()) go(nextOf(step));
    } else if (step === REPOS) await saveRepos();
    else if (step === DEPLOY) await saveDeploy();
    else if (step === AGENT) await saveAgent();
    else close();
  };

  const canNext = step === JIRA ? !!jiraUrl.trim() : step === GITLAB ? !!(gitHost === "github" ? githubUrl : gitlabUrl).trim() : step === DEPLOY ? comps.clashes.size === 0 : true;
  const pickable = (found ?? []).filter((x) => x.project);
  const shownRepos = (found ?? []).filter((x) => `${x.path} ${x.project ?? ""}`.toLowerCase().includes(repoFilter.toLowerCase()));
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
          {step !== READY && (
            <button class="btn ghost sm" disabled={busy} title="A config.json a teammate exported from Settings → Quick setup. Tokens are never in it." onClick={importShared}>
              Import a teammate's config…
            </button>
          )}
          <button class="btn ghost sm" onClick={close}>
            {step === READY ? "Close" : "Skip for now"}
          </button>
        </div>

        <div class="ob-flow">
          {flow.map((id, i) => {
            const s = STEPS[id];
            const isDone = done.has(id) && id !== step;
            return (
              <Fragment key={id}>
                {i > 0 && <i class={`ob-edge ${i - 1 === at ? "cur" : i - 1 < at && done.has(flow[i - 1]) ? "done" : ""}`} />}
                <button class={`ob-step ${id === step ? "on" : isDone ? "done" : ""}`} aria-current={id === step ? "step" : undefined} disabled={busy} onClick={() => setStep(id)}>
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
                  <span class="st">{id === step ? "Now" : isDone ? "Done" : "Next"}</span>
                </button>
              </Fragment>
            );
          })}
        </div>

        <div class="ob-body">
          {step === USES && (
            <section class="ob-page">
              <h1>
                <Glyph name="gear" size={28} />
                Which tools do you use?
              </h1>
              <p>TG Dock only shows what your tools can fill. You can connect the other one later in Settings.</p>
              {imported && (
                <div class="ob-found">
                  <Tick size={14} color="#12b76a" width={3} />
                  {imported} Pick your tools, then continue.
                </div>
              )}
              <div class="repo-pick uses" role="radiogroup" aria-label="Your tools">
                {USES_OPTIONS.map((o) => (
                  <label key={o.id}>
                    <input type="radio" name="ob-uses" checked={uses === o.id} onChange={() => setUses(o.id)} />
                    <span class="p">
                      <b>{o.title}</b>
                      <br />
                      <small class="time">{o.sub}</small>
                    </span>
                  </label>
                ))}
              </div>
            </section>
          )}

          {step === REPOS && (
            <section class="ob-page">
              <h1>
                <Folder size={28} />
                Find your local repos
              </h1>
              <p>
                Pick the folder that holds your checkouts, like <span class="code">~/code</span>. Their origins fill in GitLab and Deploy for you in the next steps, "Open in IDE" lands in the right folder and the agent can work in a
                separate worktree.
              </p>
              {scannedDirs.length > 0 && (
                <span class="time">
                  Scanned {scannedDirs.map((d, i) => (
                    <Fragment key={d}>
                      {i > 0 && ", "}
                      <span class="code">{d}</span>
                    </Fragment>
                  ))}{" "}
                  (up to 3 levels deep)
                </span>
              )}
              {found &&
                (found.length === 0 ? (
                  <p class="time" style={{ margin: 0 }}>
                    No git repos found (up to 3 levels deep)
                  </p>
                ) : (
                  <>
                    <PickTools
                      total={pickable.length}
                      picked={pickable.filter((x) => picked.has(x.path)).length}
                      onAll={() => setPicked(new Set(pickable.map((x) => x.path)))}
                      onNone={() => setPicked(new Set())}
                      filter={repoFilter}
                      onFilter={setRepoFilter}
                    />
                    <div class="repo-pick tall">
                      {shownRepos.map((x) => (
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
                          {x.project ? <span class="code">{x.project}</span> : <span class="time">no origin</span>}
                        </label>
                      ))}
                    </div>
                  </>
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

          {step === GITLAB && (
            <section class="ob-page">
              <div class="ob-ttl">
                <h1>
                  <Glyph name="lab" size={28} />
                  Connect your git host
                </h1>
              </div>
              <p>Pick one: GitLab or GitHub. You can switch later in Settings → Git host.</p>
              <div class="repo-pick uses host-pick" role="radiogroup" aria-label="Git host">
                {(
                  [
                    ["gitlab", "GitLab", "Merge requests, pipelines, deploy tags and LinearB"],
                    ["github", "GitHub", "Pull requests, reviews and checks"],
                  ] as const
                ).map(([id, title, sub]) => (
                  <label key={id}>
                    <input type="radio" name="ob-host" checked={gitHost === id} onChange={() => (setGitHost(id), setStatus(null), setError(null))} />
                    <span class="p">
                      <b>{title}</b>
                      <br />
                      <small class="time">{sub}</small>
                    </span>
                  </label>
                ))}
              </div>
              {imported && (
                <div class="ob-found">
                  <Tick size={14} color="#12b76a" width={3} />
                  {imported}
                </div>
              )}
              {prefilled && (
                <div class="ob-found">
                  <Tick size={14} color="#12b76a" width={3} />
                  Filled in from the origin of the {pickedRepos.length} {pickedRepos.length === 1 ? "repo" : "repos"} you picked. Check and add your token.
                </div>
              )}
              {gitHost === "github" ? (
                <>
                  <p class="time" style={{ margin: 0 }}>
                    A fine-grained token with read access to pull requests, contents and checks, and write access to pull requests to approve, comment and merge. A classic token needs the <span class="code">repo</span> scope.
                  </p>
                  <div class="two">
                    <div class="field">
                      <label for="o4g">Host</label>
                      <input id="o4g" class="input" value={githubUrl} placeholder="https://github.com" onInput={(e) => setGithubUrl(e.currentTarget.value)} />
                    </div>
                    <div class="field">
                      <label for="o5g">Personal access token</label>
                      <input
                        id="o5g"
                        class="input"
                        type="password"
                        autoComplete="off"
                        value={githubToken}
                        placeholder={view?.hasToken.github ? "Saved, leave empty to keep" : "Paste a token"}
                        onInput={(e) => setGithubToken(e.currentTarget.value)}
                      />
                    </div>
                  </div>
                  <div class="field">
                    <label for="o6g">Repos to watch</label>
                    <div class="chips">
                      {githubRepos.map((g) => (
                        <span key={g} class="chip-x">
                          {g}
                          <button aria-label={`Remove ${g}`} onClick={() => setGithubRepos(githubRepos.filter((x) => x !== g))}>
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        id="o6g"
                        placeholder="owner/repo…"
                        value={repoText}
                        onInput={(e) => setRepoText(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            setGithubRepos(uniqueProjects([...githubRepos, ...splitItems(repoText)]));
                            setRepoText("");
                          } else if (e.key === "Backspace" && !repoText && githubRepos.length) setGithubRepos(githubRepos.slice(0, -1));
                        }}
                      />
                    </div>
                    <small>Leave empty to see every pull request you are part of.</small>
                  </div>
                </>
              ) : (
                <>
                  <p class="time" style={{ margin: 0 }}>
                    The token needs the <span class="code">api</span> scope to create tags and run jobs.
                  </p>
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
                  {projects.length > 0 && (
                    <label class="sw">
                      <span class="t">
                        <b>
                          Watch pipelines of the {projects.length} {projects.length === 1 ? "project" : "projects"} from your repos
                        </b>
                        <small>{projects.length > WATCH_DEFAULT_MAX ? "Each project is one more request on every refresh. You can pick a few later in Settings → Git host." : "Shown on Home and in Pipelines. Change the list later in Settings → Git host."}</small>
                      </span>
                      <input type="checkbox" checked={watchOn} onChange={(e) => setWatch(e.currentTarget.checked)} />
                    </label>
                  )}
                </>
              )}
            </section>
          )}

          {step === JIRA && (
            <section class="ob-page">
              <div class="ob-ttl">
                <h1>
                  <Glyph name="jira" size={28} />
                  Connect Jira
                </h1>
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
              {boards !== null && (
                <div class="two">
                  <div class="field">
                    <label for="o-board">Board (for Sprint)</label>
                    {boards.length ? (
                      <select id="o-board" class="input" value={boardId ?? ""} onChange={(e) => setBoardId(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
                        <option value="">Pick later</option>
                        {boards.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                            {x.type ? ` (${x.type})` : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <small>No board found. Pick one later in Settings › Sprint.</small>
                    )}
                  </div>
                  <div class="field">
                    <label for="o-ready">Ready for test statuses</label>
                    <input id="o-ready" class="input" value={statusText} placeholder="Ready for test, UAT testing" onInput={(e) => setStatusText(e.currentTarget.value)} />
                    <small>Separate with commas. Can stay empty.</small>
                  </div>
                </div>
              )}
            </section>
          )}

          {step === DEPLOY && (
            <section class="ob-page wide">
              <h1>
                <Glyph name="rocket" size={28} />
                Components you deploy
              </h1>
              <p>Each component gets version tags like <span class="code">payment-v1.4.0</span>, or just <span class="code">1.4.0</span>. We read the tags of your repos on GitLab to find the prefix each one uses.</p>
              {projects.length === 0 ? (
                <p class="time" style={{ margin: 0 }}>
                  No repos picked in step 1. Add components later in Settings → Deploy.
                </p>
              ) : (
                <>
                  {!view?.hasToken.gitlab && (
                    <p class="time" style={{ margin: 0 }}>
                      GitLab isn't connected, so tags can't be read: prefixes below are guesses from the project names.
                    </p>
                  )}
                  <RepoComponentTable s={comps} />
                </>
              )}
            </section>
          )}

          {step === AGENT && (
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

          {step === READY && (
            <section class="ob-page">
              <h1>
                <Tick size={28} color="#12b76a" width={2.6} />
                You're all set
              </h1>
              <p>Here's what TG Dock will keep an eye on for you.</p>
              <ul class="ob-check">
                {flow.includes(JIRA) && <ReadyRow ok={!!c?.jira.baseUrl && !!view?.hasToken.jira} name="Jira" detail={host(c?.jira.baseUrl) || "not set"} />}
                {flow.includes(JIRA) && <ReadyRow ok={c?.sprint.boardId != null} name="Sprint board" detail={c?.sprint.boardId != null ? `board ${c.sprint.boardId}` : "pick one in Settings › Sprint"} />}
                {flow.includes(GITLAB) && c?.gitHost === "github" && (
                  <ReadyRow
                    ok={!!c.github.baseUrl && !!view?.hasToken.github}
                    name="GitHub"
                    detail={`${host(c.github.baseUrl)}${c.github.repos.length ? `, ${c.github.repos.length} ${c.github.repos.length === 1 ? "repo" : "repos"}` : ", every pull request you are part of"}`}
                  />
                )}
                {flow.includes(GITLAB) && c?.gitHost !== "github" && (
                  <ReadyRow
                    ok={!!c?.gitlab.baseUrl && !!view?.hasToken.gitlab}
                    name="GitLab"
                    detail={c?.gitlab.baseUrl ? `${host(c.gitlab.baseUrl)}${c.gitlab.groupIds.length ? `, ${c.gitlab.groupIds.length} ${c.gitlab.groupIds.length === 1 ? "group" : "groups"}` : ""}` : "not set"}
                  />
                )}
                {flow.includes(GITLAB) && (
                  <>
                    <ReadyRow ok={repos.length > 0} name="Local repos" detail={repos.length ? `${repos.length} linked` : "none yet"} />
                  </>
                )}
                {flow.includes(DEPLOY) && (
                  <>
                    <ReadyRow ok={(c?.deploy.components.length ?? 0) > 0} name="Deploy" detail={c?.deploy.components.length ? `${c.deploy.components.length} components` : "none yet"} />
                    <ReadyRow ok={!!agents && (agents[c?.agent.default ?? "claude"].path ?? "") !== ""} name="Agent" detail={c ? `${c.agent.default === "claude" ? `Claude Code, ${c.agent.claude.model}` : "Kiro"}` : ""} />
                  </>
                )}
              </ul>
            </section>
          )}




        </div>

        <div class="ob-foot">
          {step !== USES && (
            <button class="btn ghost sm" disabled={busy} onClick={() => setStep(prevOf(step))}>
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
            Step {at + 1} of {flow.length}
          </span>
          {(step === GITLAB || step === JIRA) && (
            <button class="btn ghost sm" disabled={busy || !canNext} onClick={() => void saveAndCheck()}>
              {busy ? "Testing…" : "Test connection"}
            </button>
          )}
          {step !== READY && step !== USES && (
            <button class="btn ghost sm" disabled={busy} onClick={() => go(nextOf(step))}>
              Skip
            </button>
          )}
          <button class="btn sm" disabled={busy || !canNext} onClick={next}>
            {step === READY
              ? "Open TG Dock"
              : step === USES
                ? "Continue"
                : step === JIRA && boards === null
                  ? "Connect and continue"
                  : step === REPOS && pickedRepos.length
                    ? `Add ${pickedRepos.length} and continue`
                    : step === DEPLOY && comps.chosen.length
                      ? `Add ${comps.chosen.length} and continue`
                      : "Save and continue"}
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
