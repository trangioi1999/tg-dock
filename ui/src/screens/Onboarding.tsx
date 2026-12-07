// First run: Jira → GitLab → local repos → LinearB & agent, then "Mở tg-dock". Each step saves its
// settings, sends a typed token once, and checks the connection before moving on.

import { useEffect, useState } from "preact/hooks";
import { api, asUiError, type TokenSource } from "../api";
import type { AgentDetect } from "../bindings/AgentDetect";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { RepoCandidate } from "../bindings/RepoCandidate";
import { openExternal } from "../components/common";
import { Icon } from "../components/icons";
import { Logo, Segmented } from "../components/layout";
import { splitItems } from "../lib/settingsDraft";
import { loadSettings, navigate, patchSettings, settings, toast } from "../store";

const STEPS = ["Jira", "GitLab", "Repo trên máy", "LinearB & agent"];

export function Onboarding() {
  const view = settings.value;
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = view?.config;

  // Step fields (seeded from the config, so reopening the guide shows what is set).
  const [deployment, setDeployment] = useState<"cloud" | "server">("cloud");
  const [jiraUrl, setJiraUrl] = useState("");
  const [email, setEmail] = useState("");
  const [jiraToken, setJiraToken] = useState("");
  const [gitlabUrl, setGitlabUrl] = useState("");
  const [gitlabToken, setGitlabToken] = useState("");
  const [groups, setGroups] = useState("");
  const [bot, setBot] = useState("");
  const [found, setFound] = useState<RepoCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [agents, setAgents] = useState<AgentDetect | null>(null);
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!c || seeded) return;
    setDeployment(c.jira.deployment);
    setJiraUrl(c.jira.baseUrl);
    setEmail(c.jira.email);
    setGitlabUrl(c.gitlab.baseUrl);
    setGroups(c.gitlab.groupIds.join(", "));
    setBot(c.review.linearbBot);
    setSeeded(true);
  }, [c, seeded]);

  useEffect(() => {
    if (step === 3 && !agents) api.agentDetect().then(setAgents, () => undefined);
  }, [step]);

  const fail = (message: string) => (setError(message), setBusy(false));

  /** Save fields, send a typed token, then check `target`. Moves on when it passes. */
  const checkAndNext = async (patch: Record<string, unknown>, token: { source: TokenSource; value: string } | null, target: ConnectionCheck["target"]) => {
    setBusy(true);
    setError(null);
    const result = await patchSettings(patch);
    if (result.errors.length) return fail(result.errors.join(" "));
    try {
      if (token?.value.trim()) await api.tokenSet(token.source, token.value.trim());
      await loadSettings();
      const checks = await api.connectionTest();
      const check = checks.find((x) => x.target === target);
      if (!check?.ok) return fail(check?.message ?? "Chưa kết nối được.");
      toast(check.message, "ok");
    } catch (e) {
      return fail(asUiError(e).message);
    }
    setBusy(false);
    setStep(step + 1);
  };

  const importTaskPilot = async () => {
    setBusy(true);
    try {
      const r = await api.importTaskpilot();
      await loadSettings();
      setSeeded(false);
      if (r.imported.length) toast(`Đã nhập ${r.imported.length} mục từ TaskPilot. Token cần nhập lại.`, "ok", 6000);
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
      const existing = c?.repos ?? [];
      const merged = [...existing, ...chosen.filter((x) => !existing.some((e) => e.path === x.path))];
      const r = await api.reposSet(merged);
      if (r.errors.length) return toast(r.errors.join(" "), "error");
      await loadSettings();
    }
    setStep(3);
  };

  const finish = async () => {
    setBusy(true);
    const r = await patchSettings({ "review.linearbBot": bot.trim() || "linearb-bot" });
    setBusy(false);
    if (r.errors.length) return setError(r.errors.join(" "));
    navigate("tasks");
  };

  const cloud = deployment === "cloud";
  return (
    <div class="onboarding">
      <div class="ob-card">
        <aside class="ob-side">
          <div class="row ob-brand">
            <Logo size={30} />
            <span class="strong">tg-dock</span>
          </div>
          <ol class="ob-steps">
            {STEPS.map((label, i) => (
              <li key={label} class={i === step ? "on" : i < step ? "done" : ""}>
                <button class="ob-step" onClick={() => i < step && setStep(i)} disabled={i > step} aria-current={i === step ? "step" : undefined}>
                  <span class="ob-num">{i < step ? <Icon name="check" size={12} /> : i + 1}</span>
                  {label}
                </button>
              </li>
            ))}
          </ol>
          <p class="ob-note">Token lưu trong Keychain (macOS) hoặc Credential Manager (Windows), không nằm trong file cấu hình.</p>
        </aside>
        <main class="ob-main">
          <div class="ob-body stack-16">
            {step === 0 && (
              <>
                <h1 class="ob-title">
                  <Icon name="jira" size={26} class="jira-fg" /> Kết nối Jira
                </h1>
                <p class="muted">Để lấy task của bạn, giờ đã log và sprint đang chạy.</p>
                <Segmented
                  label="Loại Jira"
                  value={deployment}
                  onChange={setDeployment}
                  options={[
                    { id: "cloud", label: "Cloud" },
                    { id: "server", label: "Server / Data Center" },
                  ]}
                />
                <label class="field">
                  <span class="field-label">Base URL</span>
                  <input class="input lg" value={jiraUrl} placeholder="https://your-company.atlassian.net" onInput={(e) => setJiraUrl(e.currentTarget.value)} />
                </label>
                {cloud && (
                  <label class="field">
                    <span class="field-label">Email đăng nhập Atlassian</span>
                    <input class="input lg" value={email} placeholder="ban@cong-ty.com" onInput={(e) => setEmail(e.currentTarget.value)} />
                  </label>
                )}
                <label class="field">
                  <span class="field-label">{cloud ? "API token" : "Personal Access Token"}</span>
                  <input
                    class="input lg"
                    type="password"
                    autoComplete="off"
                    value={jiraToken}
                    placeholder={view?.hasToken.jira ? "Đã có token · để trống để giữ" : ""}
                    onInput={(e) => setJiraToken(e.currentTarget.value)}
                  />
                  {cloud && (
                    <button class="link-btn small" onClick={() => openExternal("https://id.atlassian.com/manage-profile/security/api-tokens")}>
                      Tạo token tại id.atlassian.com
                    </button>
                  )}
                </label>
                <button class="btn secondary fit" onClick={importTaskPilot} disabled={busy}>
                  <Icon name="arrowDown" size={14} /> Nhập cài đặt từ TaskPilot
                </button>
              </>
            )}
            {step === 1 && (
              <>
                <h1 class="ob-title">
                  <Icon name="gitlab" size={26} class="gitlab-fg" /> Kết nối GitLab
                </h1>
                <p class="muted">
                  Để xem MR, pipeline, comment LinearB và tạo tag deploy. Token cần scope <code class="mono">read_api</code> để xem, <code class="mono">api</code> để tạo tag, chạy job, resolve
                  comment.
                </p>
                <label class="field">
                  <span class="field-label">Base URL</span>
                  <input class="input lg" value={gitlabUrl} placeholder="https://gitlab.com" onInput={(e) => setGitlabUrl(e.currentTarget.value)} />
                </label>
                <label class="field">
                  <span class="field-label">Personal Access Token</span>
                  <input
                    class="input lg"
                    type="password"
                    autoComplete="off"
                    value={gitlabToken}
                    placeholder={view?.hasToken.gitlab ? "Đã có token · để trống để giữ" : "glpat-…"}
                    onInput={(e) => setGitlabToken(e.currentTarget.value)}
                  />
                </label>
                <label class="field">
                  <span class="field-label">Group chứa repo</span>
                  <input class="input lg mono" value={groups} placeholder="bb, bb/platform" onInput={(e) => setGroups(e.currentTarget.value)} />
                  <span class="field-hint">Để tìm branch và MR theo mã Jira. Có thể bỏ trống, thêm sau trong Cài đặt.</span>
                </label>
              </>
            )}
            {step === 2 && (
              <>
                <h1 class="ob-title">
                  <Icon name="folder" size={26} class="accent-fg" /> Repo trên máy
                </h1>
                <p class="muted">Chọn thư mục chứa code để tg-dock mở MR trong IDE và để agent sửa comment LinearB (trong worktree riêng).</p>
                <button class="btn secondary fit" onClick={scan} disabled={busy}>
                  <Icon name="search" size={14} /> {busy ? "Đang quét…" : "Chọn thư mục để quét…"}
                </button>
                {found &&
                  (found.length === 0 ? (
                    <p class="muted small">Không thấy repo git nào (tìm sâu tối đa 3 cấp).</p>
                  ) : (
                    <div class="list-box ob-list">
                      {found.map((x) => (
                        <label key={x.path} class={`check picker-row repo-row ${x.project ? "" : "dim"}`}>
                          <input
                            type="checkbox"
                            disabled={!x.project}
                            checked={picked.has(x.path)}
                            onChange={(e) => {
                              const next = new Set(picked);
                              e.currentTarget.checked ? next.add(x.path) : next.delete(x.path);
                              setPicked(next);
                            }}
                          />
                          <span class="grow min0">
                            <span class="mono ellipsis block">{x.path}</span>
                            <span class="small muted mono">{x.project ?? "không có origin"}</span>
                          </span>
                          {x.known && <span class="pill ok">project đã cấu hình</span>}
                        </label>
                      ))}
                    </div>
                  ))}
                {(c?.repos.length ?? 0) > 0 && <p class="small muted">Đã có {c!.repos.length} repo trong cài đặt.</p>}
              </>
            )}
            {step === 3 && (
              <>
                <h1 class="ob-title">
                  <Icon name="bot" size={26} class="purple-fg" /> LinearB &amp; agent
                </h1>
                <p class="muted">Comment của bot LinearB trên MR của bạn hiện ở màn Review LinearB; agent đọc comment và sửa code giúp bạn.</p>
                <label class="field">
                  <span class="field-label">Tài khoản bot LinearB trên GitLab</span>
                  <input class="input lg mono" value={bot} placeholder="linearb-bot" onInput={(e) => setBot(e.currentTarget.value)} />
                </label>
                <div class="list-box">
                  {(["claude", "kiro"] as const).map((k) => {
                    const p = agents?.[k];
                    const ok = !!p?.path && !p.error;
                    return (
                      <div key={k} class="repo-row">
                        <Icon name="bot" size={16} class="muted" />
                        <div class="grow min0">
                          <div class="strong">{k === "claude" ? "Claude Code" : "Kiro"}</div>
                          <div class="small muted mono ellipsis">{!p ? "Đang tìm…" : (p.path ?? p.error)}</div>
                        </div>
                        {p && <span class={`pill ${ok ? "ok" : "warn"}`}>{ok ? (p.version ?? "tìm thấy") : "không thấy"}</span>}
                      </div>
                    );
                  })}
                </div>
                <p class="small muted">Không có agent nào cũng được: các màn khác vẫn dùng bình thường.</p>
              </>
            )}
            {error && (
              <p class="alert-inline" role="alert">
                <Icon name="warning" size={15} /> {error}
              </p>
            )}
          </div>
          <div class="ob-foot">
            {step > 0 && (
              <button class="btn ghost" onClick={() => (setError(null), setStep(step - 1))}>
                Quay lại
              </button>
            )}
            <span class="muted small">
              Bước {step + 1} / {STEPS.length}
            </span>
            <span class="grow" />
            {step < 3 && (
              <button class="link-btn small" onClick={() => (setError(null), setStep(step + 1))}>
                Bỏ qua
              </button>
            )}
            {step === 0 && (
              <button
                class="btn lg"
                disabled={busy || !jiraUrl.trim()}
                onClick={() =>
                  checkAndNext(
                    { "jira.deployment": deployment, "jira.baseUrl": jiraUrl.trim(), ...(cloud ? { "jira.email": email.trim() } : {}) },
                    { source: "jira", value: jiraToken },
                    "jira",
                  )
                }
              >
                {busy ? "Đang kiểm tra…" : "Kiểm tra & tiếp tục"}
              </button>
            )}
            {step === 1 && (
              <button
                class="btn lg"
                disabled={busy || !gitlabUrl.trim()}
                onClick={() => checkAndNext({ "gitlab.baseUrl": gitlabUrl.trim(), "gitlab.groupIds": splitItems(groups) }, { source: "gitlab", value: gitlabToken }, "gitlab")}
              >
                {busy ? "Đang kiểm tra…" : "Kiểm tra & tiếp tục"}
              </button>
            )}
            {step === 2 && (
              <button class="btn lg" disabled={busy} onClick={saveRepos}>
                {picked.size && found ? `Thêm ${picked.size} repo & tiếp tục` : "Tiếp tục"}
              </button>
            )}
            {step === 3 && (
              <button class="btn lg" disabled={busy} onClick={finish}>
                Mở tg-dock
              </button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
