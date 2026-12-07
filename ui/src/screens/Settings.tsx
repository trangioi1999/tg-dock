// "Cài đặt": the config as a draft (saved with "Lưu", only changed keys), tokens (saved at once, to
// the keychain), connection test, local repos, agent detection and worktree cleanup.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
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
import type { WeekdayId } from "../bindings/WeekdayId";
import type { WorktreeUsage } from "../bindings/WorktreeUsage";
import { IconButton, Skeleton } from "../components/common";
import { Icon } from "../components/icons";
import { Dialog, Header, Segmented } from "../components/layout";
import { changedKeys, formatBytes, patchOf, splitItems, tabOf, toDraft, type Draft, type DraftKey, type SettingsTab } from "../lib/settingsDraft";
import { loadSettings, navigate, patchSettings, settings, toast } from "../store";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "connect", label: "Kết nối" },
  { id: "repos", label: "Repo trên máy" },
  { id: "sprint", label: "Sprint" },
  { id: "deploy", label: "Deploy" },
  { id: "agent", label: "LinearB & agent" },
  { id: "system", label: "Hệ thống" },
];

/** Old tab names used by `goSettings` callers. */
const TAB_ALIAS: Record<string, SettingsTab> = { jira: "connect", gitlab: "connect", review: "agent", deploy: "deploy", sprint: "sprint", repos: "repos", system: "system" };

// Kept while the app is open, so leaving the screen does not lose unsaved edits.
const draft = signal<Draft | null>(null);
const fieldErrors = signal<Record<string, string>>({});
const checks = signal<ConnectionCheck[] | null>(null);
const testing = signal(false);

function initialTab(): SettingsTab {
  const asked = sessionStorage.getItem("tg-dock.settingsTab");
  sessionStorage.removeItem("tg-dock.settingsTab");
  return (asked && (TAB_ALIAS[asked] ?? (TABS.some((t) => t.id === asked) ? (asked as SettingsTab) : undefined))) || "connect";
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
  const changedTabs = new Set(changed.map(tabOf));

  const save = async () => {
    if (!view || !d) return;
    setSaving(true);
    const before = d;
    const result = await patchSettings(patchOf(view.config, d));
    setSaving(false);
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
    else if (failed) toast(`Đã lưu, còn ${failed} mục chưa hợp lệ.`, "error");
    else toast("Đã lưu cài đặt", "ok");
    if (failed) setTab(tabOf(Object.keys(result.fieldErrors)[0]));
  };

  return (
    <>
      <Header
        title="Cài đặt"
        subtitle="Lưu trong thư mục cấu hình của app · token nằm trong Keychain / Credential Manager"
        right={
          <div class="row">
            {changed.length > 0 && <span class="small muted">{changed.length} thay đổi chưa lưu</span>}
            {changed.length > 0 && (
              <button class="btn secondary" onClick={() => view && (draft.value = toDraft(view.config), (fieldErrors.value = {}))}>
                Hoàn tác
              </button>
            )}
            <button class="btn secondary" onClick={testConnection} disabled={testing.value}>
              {testing.value ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
            </button>
            <button class="btn" onClick={save} disabled={saving || changed.length === 0}>
              {saving ? "Đang lưu…" : "Lưu"}
            </button>
          </div>
        }
        tabs={
          <div class="tabs" role="tablist" aria-label="Nhóm cài đặt">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={t.id === tab} class={`tab ${t.id === tab ? "active" : ""}`} onClick={() => setTab(t.id)}>
                {t.label}
                {errorTabs.has(t.id) ? <span class="tab-dot err" title="Có mục chưa hợp lệ" /> : changedTabs.has(t.id) && <span class="tab-dot" title="Có thay đổi chưa lưu" />}
              </button>
            ))}
          </div>
        }
      />
      <div class="content">
        {!view || !d ? (
          <Skeleton label="Đang tải cài đặt" />
        ) : (
          <div class="settings-page stack-16" role="tabpanel">
            <SettingsTabBody tab={tab} view={view} d={d} />
          </div>
        )}
      </div>
    </>
  );
}

function SettingsTabBody({ tab, view, d }: { tab: SettingsTab; view: SettingsView; d: Draft }) {
  switch (tab) {
    case "connect":
      return <ConnectTab view={view} d={d} />;
    case "repos":
      return <ReposTab view={view} d={d} />;
    case "sprint":
      return <SprintTab d={d} />;
    case "deploy":
      return <DeployTab d={d} />;
    case "agent":
      return <AgentTab view={view} d={d} />;
    case "system":
      return <SystemTab view={view} d={d} />;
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

function Field(props: { label: string; k?: DraftKey; hint?: ComponentChildren; children: ComponentChildren; id?: string; wide?: boolean }) {
  const error = props.k ? fieldErrors.value[props.k] : undefined;
  return (
    <div class={`field ${props.wide ? "span-2" : ""}`}>
      <label for={props.id}>{props.label}</label>
      {props.children}
      {error ? (
        <span class="field-error" role="alert">
          {error}
        </span>
      ) : (
        props.hint && <span class="field-hint">{props.hint}</span>
      )}
    </div>
  );
}

function TextInput(props: { k: DraftKey; d: Draft; id: string; placeholder?: string; mono?: boolean }) {
  return (
    <input
      id={props.id}
      class={`input ${props.mono ? "mono" : ""} ${fieldErrors.value[props.k] ? "invalid" : ""}`}
      value={String(props.d[props.k] ?? "")}
      placeholder={props.placeholder}
      onInput={(e) => set(props.k, e.currentTarget.value)}
      spellcheck={false}
    />
  );
}

function NumberInput(props: { k: DraftKey; d: Draft; id: string; min?: number; max?: number; step?: number; nullable?: boolean }) {
  const v = props.d[props.k];
  return (
    <input
      id={props.id}
      class={`input num ${fieldErrors.value[props.k] ? "invalid" : ""}`}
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
    <label class="toggle-row">
      <input type="checkbox" class="switch" checked={!!props.d[props.k]} onChange={(e) => set(props.k, e.currentTarget.checked)} />
      <span class="grow">
        <span class="strong">{props.label}</span>
        {props.hint && <span class="small muted block">{props.hint}</span>}
      </span>
    </label>
  );
}

/** Removable chips plus an inline "+ Thêm" input. */
function ChipsInput(props: { k: DraftKey; d: Draft; addLabel: string; placeholder: string; mono?: boolean }) {
  const items = (props.d[props.k] as string[] | undefined) ?? [];
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const commit = () => {
    const extra = splitItems(text).filter((x) => !items.includes(x));
    if (extra.length) set(props.k, [...items, ...extra]);
    setText("");
    setAdding(false);
  };
  return (
    <div class="chips-input">
      {items.map((item) => (
        <span key={item} class={`chip ${props.mono ? "mono" : ""}`}>
          {item}
          <button class="chip-x" aria-label={`Bỏ ${item}`} onClick={() => set(props.k, items.filter((x) => x !== item))}>
            <Icon name="close" size={11} />
          </button>
        </span>
      ))}
      {adding ? (
        <input
          class="input chip-edit mono"
          autoFocus
          value={text}
          placeholder={props.placeholder}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") (setText(""), setAdding(false));
          }}
          onBlur={commit}
        />
      ) : (
        <button class="chip add" onClick={() => setAdding(true)}>
          + {props.addLabel}
        </button>
      )}
    </div>
  );
}

function CheckBadge({ check }: { check?: ConnectionCheck }) {
  if (!check) return null;
  return (
    <span class={`pill ${check.ok ? "ok" : "err"}`} title={check.message}>
      <Icon name={check.ok ? "check" : "cross"} size={12} />
      {check.ok ? `kết nối được · ${check.elapsedMs} ms` : check.message}
    </span>
  );
}

const checkOf = (target: ConnectionCheck["target"]) => checks.value?.find((c) => c.target === target);

// ---------- Kết nối ----------

/** After an import: reload the settings and drop the old draft so the form shows the new values. */
async function afterImport(r: { imported: string[]; files: string[]; errors: string[] } | null, what: string) {
  if (!r) return;
  const view = await loadSettings();
  draft.value = toDraft(view.config);
  fieldErrors.value = {};
  if (r.imported.length) toast(`Đã nhập ${what}${r.files[0] ? ` từ ${r.files[0]}` : ""}. Token vẫn giữ nguyên trong Keychain / Credential Manager.`, "ok", 7000);
  if (r.errors.length) toast(r.errors.join(" "), "error", 9000);
}

/** Quick set-up: take the config from TaskPilot or a file, or walk through the first-run steps. */
function QuickSetup({ empty }: { empty: boolean }) {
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
    <section class={`card card-pad quick-setup ${empty ? "accent" : ""}`} aria-labelledby="s-quick">
      <div class="grow min0">
        <h2 id="s-quick" class="card-title">
          {empty ? "Chưa có cấu hình? Lấy nhanh" : "Thiết lập nhanh"}
        </h2>
        <p class="small muted">Lấy lại cấu hình có sẵn trên máy thay vì gõ tay. Token không nằm trong file nên vẫn giữ nguyên.</p>
      </div>
      <div class="row wrap">
        <button class="btn secondary" disabled={busy} onClick={() => run(async () => afterImport(await api.importTaskpilot(), "cài đặt TaskPilot"))}>
          Nhập từ TaskPilot
        </button>
        <button
          class="btn secondary"
          disabled={busy}
          title="config.json của TG Dock (bản sao lưu, máy khác) hoặc settings.json của VS Code / Kiro"
          onClick={() => run(async () => afterImport(await api.configImportFile(), "cấu hình"))}
        >
          Nhập từ file…
        </button>
        <button class={`btn ${empty ? "" : "secondary"}`} disabled={busy} onClick={() => navigate("onboarding")}>
          Mở hướng dẫn lần đầu
        </button>
      </div>
    </section>
  );
}

function ConnectTab({ view, d }: { view: SettingsView; d: Draft }) {
  const cloud = d["jira.deployment"] !== "server";
  const empty = !view.config.jira.baseUrl || !view.config.gitlab.baseUrl || view.config.gitlab.baseUrl === "https://gitlab.com";
  return (
    <>
      <QuickSetup empty={empty} />
      <section class="card card-pad stack-12" aria-labelledby="s-jira">
        <div class="row">
          <Icon name="jira" size={18} class="jira-fg" />
          <h2 id="s-jira" class="card-title">
            Jira
          </h2>
          <CheckBadge check={checkOf("jira")} />
        </div>
        <Field label="Loại">
          <Segmented
            label="Loại Jira"
            value={cloud ? "cloud" : "server"}
            onChange={(v) => set("jira.deployment", v)}
            options={[
              { id: "cloud", label: "Cloud" },
              { id: "server", label: "Server / Data Center" },
            ]}
          />
        </Field>
        <div class="form-grid">
          <Field label="Base URL" k="jira.baseUrl" id="f-jurl">
            <TextInput k="jira.baseUrl" d={d} id="f-jurl" placeholder="https://your-company.atlassian.net" />
          </Field>
          {cloud && (
            <Field label="Email đăng nhập" k="jira.email" id="f-email" hint="Chỉ dùng cho Cloud">
              <TextInput k="jira.email" d={d} id="f-email" placeholder="ban@cong-ty.vn" />
            </Field>
          )}
        </div>
        <TokenRow source="jira" label={cloud ? "API token" : "Personal Access Token"} has={view.hasToken.jira} />
        <div class="form-grid">
          <Field label="JQL" k="jira.jql" id="f-jql">
            <textarea id="f-jql" class={`input mono ${fieldErrors.value["jira.jql"] ? "invalid" : ""}`} rows={2} value={String(d["jira.jql"] ?? "")} onInput={(e) => set("jira.jql", e.currentTarget.value)} spellcheck={false} />
          </Field>
          <Field label="Số task tối đa" k="jira.maxResults" id="f-max">
            <NumberInput k="jira.maxResults" d={d} id="f-max" min={1} max={1000} />
          </Field>
        </div>
      </section>

      <section class="card card-pad stack-12" aria-labelledby="s-gl">
        <div class="row">
          <Icon name="gitlab" size={18} class="gitlab-fg" />
          <h2 id="s-gl" class="card-title">
            GitLab
          </h2>
          <CheckBadge check={checkOf("gitlab")} />
        </div>
        <Field label="Base URL" k="gitlab.baseUrl" id="f-gurl">
          <TextInput k="gitlab.baseUrl" d={d} id="f-gurl" placeholder="https://gitlab.com" />
        </Field>
        <TokenRow source="gitlab" label="Token cá nhân" note="scope api" has={view.hasToken.gitlab} />
        <Field label="Group chứa repo (tìm branch / MR theo mã Jira)" k="gitlab.groupIds" hint="Đường dẫn group, ví dụ bb hoặc bb/platform.">
          <ChipsInput k="gitlab.groupIds" d={d} addLabel="Thêm group" placeholder="bb/platform" mono />
        </Field>
        <Field label="Project theo dõi pipeline" k="gitlab.projectIds">
          <ChipsInput k="gitlab.projectIds" d={d} addLabel="Thêm project" placeholder="bb/payment-service" mono />
          <ProjectPicker d={d} k="gitlab.projectIds" />
        </Field>
      </section>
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
      toast(`Đã lưu ${label}`, "ok");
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
      toast(`Đã xóa ${label}`, "ok");
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
    setConfirmClear(false);
  };
  return (
    <div class="token-row">
      <Icon name="lock" size={16} class={has ? "ok-fg" : "muted"} />
      <span class="grow">
        <strong>{label}</strong>{" "}
        <span class="muted">{has ? "đã lưu trong Keychain / Credential Manager" : "chưa có"}</span>
        {note && <span class="muted"> · {note}</span>}
      </span>
      <button class="btn secondary small" onClick={() => setOpen(true)}>
        {has ? "Đổi token…" : "Thêm token…"}
      </button>
      {has && (
        <button class="link-btn danger" onClick={() => setConfirmClear(true)}>
          Xóa
        </button>
      )}
      {open && (
        <Dialog
          title={`${has ? "Đổi" : "Thêm"} ${label}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button class="btn secondary" onClick={() => setOpen(false)}>
                Hủy
              </button>
              <button class="btn" disabled={!value.trim() || busy} onClick={saveToken}>
                Lưu token
              </button>
            </>
          }
        >
          <div class="stack-8">
            <input
              class="input mono"
              type="password"
              autoComplete="off"
              placeholder="Dán token vào đây"
              aria-label={label}
              value={value}
              onInput={(e) => setValue(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && value.trim() && saveToken()}
            />
            <p class="small muted">Token chỉ được lưu trong Keychain / Credential Manager, không ghi vào file cấu hình hay log, và giao diện không đọc lại được.</p>
          </div>
        </Dialog>
      )}
      {confirmClear && (
        <Dialog
          title={`Xóa ${label}?`}
          onClose={() => setConfirmClear(false)}
          footer={
            <>
              <button class="btn secondary" onClick={() => setConfirmClear(false)}>
                Hủy
              </button>
              <button class="btn danger" onClick={clearToken}>
                Xóa token
              </button>
            </>
          }
        >
          <p>Các màn hình dùng {source === "jira" ? "Jira" : "GitLab"} sẽ dừng tải cho tới khi bạn thêm token mới.</p>
        </Dialog>
      )}
    </div>
  );
}

function ProjectPicker({ d, k }: { d: Draft; k: DraftKey }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ProjectOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const chosen = (d[k] as string[]) ?? [];
  const load = async () => {
    setError(null);
    setItems(null);
    try {
      setItems(await api.gitlabProjects((d["gitlab.groupIds"] as string[]) ?? []));
    } catch (e) {
      setError(asUiError(e).message);
    }
  };
  if (!open) {
    return (
      <button class="link-btn small" onClick={() => (setOpen(true), void load())}>
        Chọn từ danh sách project trong group…
      </button>
    );
  }
  const shown = (items ?? []).filter((p) => p.path.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div class="picker card">
      <div class="row picker-head">
        <div class="search-box grow">
          <Icon name="search" size={14} class="muted" />
          <input class="bare" placeholder="Lọc project…" aria-label="Lọc project" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
        </div>
        <IconButton icon="refresh" label="Tải lại danh sách project" onClick={load} />
        <IconButton icon="close" label="Đóng danh sách project" onClick={() => setOpen(false)} />
      </div>
      {error ? (
        <p class="small error-fg pad-10">{error}</p>
      ) : !items ? (
        <p class="small muted pad-10">Đang tải project…</p>
      ) : shown.length === 0 ? (
        <p class="small muted pad-10">Không có project nào khớp.</p>
      ) : (
        <div class="picker-list">
          {shown.map((p) => (
            <label key={p.path} class="check picker-row">
              <input
                type="checkbox"
                checked={chosen.includes(p.path)}
                onChange={(e) => set(k, e.currentTarget.checked ? [...chosen, p.path] : chosen.filter((x) => x !== p.path))}
              />
              <span class="mono">{p.path}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Repo trên máy ----------

const REPO_STATE = {
  ok: { text: "khớp origin", cls: "ok" },
  missing: { text: "chưa có thư mục trên máy", cls: "warn" },
  not_git: { text: "không phải repo git / không có origin", cls: "warn" },
  mismatch: { text: "origin là project khác", cls: "err" },
} as const;

function ReposTab({ view, d }: { view: SettingsView; d: Draft }) {
  const repos = (d.repos as RepoLink[]) ?? [];
  const [statuses, setStatuses] = useState<RepoStatus[] | null>(null);
  const [found, setFound] = useState<RepoCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [scanning, setScanning] = useState(false);
  const [path, setPath] = useState("");
  const [project, setProject] = useState("");

  useEffect(() => {
    api.reposStatus().then(setStatuses, () => setStatuses([]));
  }, [view.config.repos]);

  const add = (links: RepoLink[]) => {
    const next = [...repos];
    for (const l of links) if (!next.some((r) => r.path === l.path)) next.push(l);
    set("repos", next);
  };
  const scanFolder = async () => {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      setScanning(true);
      const list = await api.reposScan(dir);
      setFound(list);
      setPicked(new Set(list.filter((c) => c.known && c.project && !repos.some((r) => r.path === c.path)).map((c) => c.path)));
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setScanning(false);
    }
  };
  const chooseFolder = async () => {
    try {
      const dir = await api.pickFolder();
      if (!dir) return;
      const list = await api.reposScan(dir);
      const top = list.find((c) => c.path === dir) ?? (list.length === 1 ? list[0] : undefined);
      if (top?.project) add([{ path: top.path, project: top.project }]);
      else {
        setPath(dir);
        toast("Không đọc được origin của thư mục này: hãy nhập project GitLab.", "info");
      }
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
  };
  const statusOf = (r: RepoLink) => statuses?.find((s) => s.path === r.path && s.project === r.project);

  return (
    <section class="card card-pad stack-12" aria-labelledby="s-repos">
      <div class="row wrap">
        <h2 id="s-repos" class="card-title grow">
          Repo trên máy
        </h2>
        <button class="btn secondary" onClick={chooseFolder}>
          <Icon name="folder" size={14} /> Chọn thư mục…
        </button>
        <button class="btn secondary" onClick={scanFolder} disabled={scanning}>
          <Icon name="search" size={14} /> {scanning ? "Đang quét…" : "Quét một thư mục…"}
        </button>
      </div>
      <p class="small muted">Dùng để mở MR trong IDE và để agent sửa comment LinearB: TG Dock tạo worktree từ repo này, không đụng vào thư mục bạn đang làm.</p>
      {fieldErrors.value.repos && <p class="field-error">{fieldErrors.value.repos}</p>}
      {repos.length === 0 ? (
        <p class="boxed small muted">Chưa có repo nào. Chọn thư mục repo hoặc quét một thư mục chứa nhiều repo.</p>
      ) : (
        <div class="list-box">
          {repos.map((r) => {
            const saved = view.config.repos.some((x) => x.path === r.path && x.project === r.project);
            const st = statusOf(r);
            return (
              <div key={r.path} class="repo-row">
                <Icon name="folder" size={16} class="muted" />
                <div class="grow min0">
                  <div class="mono ellipsis">{r.path}</div>
                  <div class="small muted mono">{r.project}</div>
                </div>
                {!saved ? (
                  <span class="pill accent">chưa lưu</span>
                ) : st ? (
                  <span class={`pill ${REPO_STATE[st.state].cls}`} title={st.actual ? `origin: ${st.actual}` : undefined}>
                    {REPO_STATE[st.state].text}
                  </span>
                ) : null}
                <IconButton icon="trash" label={`Bỏ ${r.path}`} onClick={() => set("repos", repos.filter((x) => x.path !== r.path))} />
              </div>
            );
          })}
        </div>
      )}
      <div class="form-grid three">
        <input class="input mono" placeholder="~/code/payment-service" aria-label="Đường dẫn repo" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
        <input class="input mono" placeholder="bb/payment-service" aria-label="Project GitLab" value={project} onInput={(e) => setProject(e.currentTarget.value)} />
        <button
          class="btn secondary"
          disabled={!path.trim() || !project.trim()}
          onClick={() => {
            add([{ path: path.trim(), project: project.trim() }]);
            setPath("");
            setProject("");
          }}
        >
          <Icon name="plus" size={14} /> Thêm
        </button>
      </div>
      {found && (
        <Dialog
          title={`Tìm thấy ${found.length} repo`}
          wide
          onClose={() => setFound(null)}
          footer={
            <>
              <button class="btn secondary" onClick={() => setFound(null)}>
                Hủy
              </button>
              <button
                class="btn"
                disabled={picked.size === 0}
                onClick={() => {
                  add(found.filter((c) => picked.has(c.path) && c.project).map((c) => ({ path: c.path, project: c.project! })));
                  setFound(null);
                }}
              >
                Thêm {picked.size} repo
              </button>
            </>
          }
        >
          {found.length === 0 ? (
            <p class="muted">Không thấy repo git nào (tìm sâu tối đa 3 cấp).</p>
          ) : (
            <div class="stack-4">
              {found.map((c) => (
                <label key={c.path} class={`check picker-row ${c.project ? "" : "dim"}`}>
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
                  <span class="grow min0">
                    <span class="mono ellipsis block">{c.path}</span>
                    <span class="small muted mono">{c.project ?? "không có origin"}</span>
                  </span>
                  {c.known ? <span class="pill ok">project đã cấu hình</span> : c.project && <span class="pill">project khác</span>}
                </label>
              ))}
            </div>
          )}
        </Dialog>
      )}
    </section>
  );
}

// ---------- Sprint ----------

const WEEKDAYS: { id: WeekdayId; label: string }[] = [
  { id: "mon", label: "T2" },
  { id: "tue", label: "T3" },
  { id: "wed", label: "T4" },
  { id: "thu", label: "T5" },
  { id: "fri", label: "T6" },
  { id: "sat", label: "T7" },
  { id: "sun", label: "CN" },
];

function SprintTab({ d }: { d: Draft }) {
  const [boards, setBoards] = useState<BoardOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const days = (d["sprint.workDays"] as WeekdayId[]) ?? [];
  const loadBoards = async () => {
    setError(null);
    try {
      setBoards(await api.jiraBoards());
    } catch (e) {
      setError(asUiError(e).message);
    }
  };
  useEffect(() => void loadBoards(), []);
  const boardId = d["sprint.boardId"] as number | null;
  return (
    <section class="card card-pad stack-12" aria-labelledby="s-sprint">
      <div class="row">
        <h2 id="s-sprint" class="card-title">
          Sprint
        </h2>
        <CheckBadge check={checkOf("board")} />
      </div>
      <div class="form-grid">
        <Field label="Jira board" k="sprint.boardId" id="f-board" hint={error ?? "Board Scrum có sprint đang chạy."}>
          {boards && boards.length > 0 ? (
            <select id="f-board" class="input" value={boardId === null ? "" : String(boardId)} onChange={(e) => set("sprint.boardId", e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
              <option value="">— Chọn board —</option>
              {boardId !== null && !boards.some((b) => b.id === boardId) && <option value={String(boardId)}>Board {boardId}</option>}
              {boards.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({b.id}){b.type ? ` · ${b.type}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <NumberInput k="sprint.boardId" d={d} id="f-board" min={1} nullable />
          )}
        </Field>
        <Field label="Giờ chuẩn mỗi ngày" k="sprint.hoursPerDay" id="f-hours">
          <NumberInput k="sprint.hoursPerDay" d={d} id="f-hours" min={0.5} max={24} step={0.5} />
        </Field>
      </div>
      <Field label="Ngày làm việc" k="sprint.workDays">
        <div class="row wrap">
          {WEEKDAYS.map((w) => (
            <button
              key={w.id}
              class={`chip toggle ${days.includes(w.id) ? "on" : ""}`}
              aria-pressed={days.includes(w.id)}
              onClick={() => set("sprint.workDays", days.includes(w.id) ? days.filter((x) => x !== w.id) : WEEKDAYS.map((x) => x.id).filter((x) => x === w.id || days.includes(x)))}
            >
              {w.label}
            </button>
          ))}
        </div>
      </Field>
      <p class="small muted">FTE ngày = task đạt ÷ task có log giờ. Task đạt khi thuộc sprint đang chạy (subtask tính theo task cha) và trong ngày có push chứa mã Jira, nên cần cả GitLab.</p>
    </section>
  );
}

// ---------- Deploy ----------

function DeployTab({ d }: { d: Draft }) {
  const components = (d["deploy.components"] as DeployComponentConfig[]) ?? [];
  const presets = (d["deploy.presets"] as DeployPreset[]) ?? [];
  const update = (i: number, patch: Partial<DeployComponentConfig>) => set("deploy.components", components.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const updatePreset = (i: number, patch: Partial<DeployPreset>) => set("deploy.presets", presets.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <>
      <section class="card card-pad stack-12" aria-labelledby="s-comp">
        <h2 id="s-comp" class="card-title">
          Thành phần deploy
        </h2>
        <Field label="Nhánh được tạo tag" k="deploy.branches">
          <ChipsInput k="deploy.branches" d={d} addLabel="Thêm nhánh" placeholder="develop" mono />
        </Field>
        <Field label="Thành phần" k="deploy.components" hint="Mỗi thành phần là một project GitLab và tiền tố tag (vd payment-v → payment-v1.4.2). Nhóm theo phần đầu của project.">
          <div class="comp-table">
            <div class="comp-row head small muted">
              <span>Tên</span>
              <span>Project</span>
              <span>Tiền tố tag</span>
              <span>Màu</span>
              <span />
            </div>
            {components.map((c, i) => (
              <div key={i} class="comp-row">
                <input class="input" aria-label={`Tên thành phần ${i + 1}`} value={c.name} placeholder="payment" onInput={(e) => update(i, { name: e.currentTarget.value })} />
                <input class="input mono" aria-label={`Project của thành phần ${i + 1}`} value={c.project} placeholder="bb/payment-service" onInput={(e) => update(i, { project: e.currentTarget.value })} />
                <input class="input mono" aria-label={`Tiền tố tag của thành phần ${i + 1}`} value={c.tagPrefix} placeholder="payment-v" onInput={(e) => update(i, { tagPrefix: e.currentTarget.value })} />
                <input class="color" type="color" aria-label={`Màu của thành phần ${i + 1}`} value={c.color ?? "#2f6bff"} onInput={(e) => update(i, { color: e.currentTarget.value })} />
                <IconButton icon="trash" label={`Bỏ thành phần ${c.name || i + 1}`} onClick={() => set("deploy.components", components.filter((_, j) => j !== i))} />
              </div>
            ))}
            <button class="btn secondary small fit" onClick={() => set("deploy.components", [...components, { name: "", project: "", tagPrefix: "" }])}>
              <Icon name="plus" size={13} /> Thêm thành phần
            </button>
          </div>
        </Field>
      </section>
      <section class="card card-pad stack-12" aria-labelledby="s-presets">
        <h2 id="s-presets" class="card-title">
          Bộ chọn nhanh
        </h2>
        <p class="small muted">Dùng ở nút "Chọn nhanh" trên màn Deploy. Bộ "Mọi thứ có commit mới" luôn có sẵn.</p>
        {fieldErrors.value["deploy.presets"] && <p class="field-error">{fieldErrors.value["deploy.presets"]}</p>}
        {presets.map((p, i) => (
          <div key={i} class="preset-row">
            <input class="input" aria-label={`Tên bộ ${i + 1}`} value={p.name} placeholder="Thanh toán" onInput={(e) => updatePreset(i, { name: e.currentTarget.value })} />
            <div class="row wrap grow">
              {components
                .filter((c) => c.name)
                .map((c) => (
                  <button
                    key={c.name}
                    class={`chip toggle ${p.components.includes(c.name) ? "on" : ""}`}
                    aria-pressed={p.components.includes(c.name)}
                    onClick={() => updatePreset(i, { components: p.components.includes(c.name) ? p.components.filter((x) => x !== c.name) : [...p.components, c.name] })}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
            <IconButton icon="trash" label={`Bỏ bộ ${p.name || i + 1}`} onClick={() => set("deploy.presets", presets.filter((_, j) => j !== i))} />
          </div>
        ))}
        <button class="btn secondary small fit" onClick={() => set("deploy.presets", [...presets, { name: "", components: [] }])}>
          <Icon name="plus" size={13} /> Thêm bộ
        </button>
      </section>
    </>
  );
}

// ---------- LinearB & agent ----------

function AgentTab({ view, d }: { view: SettingsView; d: Draft }) {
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
  return (
    <>
      <section class="card card-pad stack-12" aria-labelledby="s-lb">
        <h2 id="s-lb" class="card-title">
          LinearB
        </h2>
        <div class="form-grid">
          <Field label="Tài khoản bot LinearB trên GitLab" k="review.linearbBot" id="f-bot" hint="Comment của tài khoản này hiện ở màn Review LinearB.">
            <TextInput k="review.linearbBot" d={d} id="f-bot" placeholder="linearb-bot" mono />
          </Field>
          <Field label="Thư mục worktree" k="review.worktreeRoot" id="f-wt" hint="Nơi tạo worktree khi mở MR trong IDE hoặc khi agent sửa.">
            <TextInput k="review.worktreeRoot" d={d} id="f-wt" placeholder="~/.tg-dock/worktrees" mono />
          </Field>
        </div>
        <Worktrees />
      </section>
      <section class="card card-pad stack-12" aria-labelledby="s-agent">
        <div class="row">
          <h2 id="s-agent" class="card-title grow">
            Agent
          </h2>
          <button class="btn secondary small" onClick={detect} disabled={detecting}>
            <Icon name="refresh" size={13} class={detecting ? "spin" : ""} /> Dò lại
          </button>
        </div>
        <div class="form-grid">
          <Field label="Agent mặc định" k="agent.default">
            <Segmented
              label="Agent mặc định"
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
          <Field label="Thời gian tối đa mỗi lần chạy (phút)" k="agent.timeoutMinutes" id="f-timeout">
            <NumberInput k="agent.timeoutMinutes" d={d} id="f-timeout" min={1} max={120} />
          </Field>
          <Field label="Số agent chạy song song" k="agent.maxParallel">
            <Segmented label="Số agent chạy song song" value={String(d["agent.maxParallel"])} onChange={(v) => set("agent.maxParallel", Number(v))} options={["1", "2", "3"].map((n) => ({ id: n, label: n }))} />
          </Field>
        </div>
        <div class="list-box">
          <ProbeRow name="Claude Code" probe={detected?.claude} />
          <ProbeRow name="Kiro" probe={detected?.kiro} />
        </div>
        <p class="small muted">
          Lệnh và tham số của agent chỉ sửa được trong file cấu hình (<code class="mono">agent.claude.command</code>, <code class="mono">agent.kiro.command</code>), để giao diện không thể bị dùng để chạy lệnh tùy ý.
        </p>
      </section>
    </>
  );
}

function ProbeRow({ name, probe }: { name: string; probe?: AgentProbe }) {
  return (
    <div class="repo-row">
      <Icon name="bot" size={16} class="muted" />
      <div class="grow min0">
        <div class="strong">
          {name} <span class="mono small muted">{probe?.command}</span>
        </div>
        <div class="small muted mono ellipsis">{!probe ? "Đang dò…" : probe.path ? `${probe.path}${probe.version ? ` · ${probe.version}` : ""}` : probe.error}</div>
        {probe?.path && probe.error && <div class="small error-fg">{probe.error}</div>}
      </div>
      {probe && <span class={`pill ${probe.path && !probe.error ? "ok" : "warn"}`}>{probe.path && !probe.error ? "sẵn sàng" : "chưa dùng được"}</span>}
    </div>
  );
}

function Worktrees() {
  const [usage, setUsage] = useState<WorktreeUsage | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => api.worktreesUsage().then(setUsage, () => setUsage(null));
  useEffect(() => void load(), []);
  const clean = async () => {
    setBusy(true);
    try {
      const r = await api.worktreesClean();
      toast(`Đã xóa ${r.removed} worktree, giải phóng ${formatBytes(r.freedBytes)}${r.kept ? ` · giữ ${r.kept} đang dùng` : ""}${r.errors.length ? ` · ${r.errors.length} lỗi` : ""}`, r.errors.length ? "error" : "ok", 6000);
      await load();
    } catch (e) {
      toast(asUiError(e).message, "error");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return (
    <div class="token-row">
      <Icon name="folder" size={16} class="muted" />
      <span class="grow">
        <strong>Worktree</strong> <span class="muted">{usage ? `${usage.count} thư mục · ${formatBytes(usage.bytes)}` : "…"}</span>
      </span>
      <button class="btn secondary small" disabled={!usage || usage.count === 0 || busy} onClick={() => setConfirm(true)}>
        Dọn worktree…
      </button>
      {confirm && (
        <Dialog
          title="Dọn worktree?"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button class="btn secondary" onClick={() => setConfirm(false)}>
                Hủy
              </button>
              <button class="btn danger" disabled={busy} onClick={clean}>
                Xóa worktree không dùng
              </button>
            </>
          }
        >
          <p>Xóa các worktree trong {usage?.root} mà không lần chạy nào còn giữ. Thay đổi chưa push trong đó sẽ mất.</p>
        </Dialog>
      )}
    </div>
  );
}

// ---------- Hệ thống ----------

function SystemTab({ view, d }: { view: SettingsView; d: Draft }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => void api.appInfo().then(setInfo, () => undefined), []);
  return (
    <>
      <section class="card card-pad stack-12" aria-labelledby="s-ui">
        <h2 id="s-ui" class="card-title">
          Giao diện
        </h2>
        <Field label="Giao diện" k="ui.theme" hint="Áp dụng ngay khi bấm Lưu.">
          <Segmented
            label="Giao diện"
            value={String(d["ui.theme"])}
            onChange={(v) => set("ui.theme", v)}
            options={[
              { id: "system", label: "Theo hệ thống" },
              { id: "light", label: "Sáng", icon: "sun" },
              { id: "dark", label: "Tối", icon: "moon" },
            ]}
          />
        </Field>
      </section>
      <section class="card card-pad stack-12" aria-labelledby="s-sys">
        <h2 id="s-sys" class="card-title">
          Chạy nền và thông báo
        </h2>
        <Toggle k="system.tray" d={d} label="Biểu tượng trên thanh menu / khay hệ thống" hint="Đóng cửa sổ thì app vẫn chạy để làm mới và báo tin." />
        <Toggle k="system.launchAtLogin" d={d} label="Mở cùng máy" />
        <div class="form-grid">
          <Field label="Làm mới MR và LinearB mỗi (phút)" k="system.pollMinutes" id="f-poll">
            <NumberInput k="system.pollMinutes" d={d} id="f-poll" min={1} max={120} />
          </Field>
          <Field label="Giữ dữ liệu trong (giây)" k="cache.ttlSeconds" id="f-ttl" hint="Quá thời gian này, mở màn hình sẽ tải lại.">
            <NumberInput k="cache.ttlSeconds" d={d} id="f-ttl" min={0} max={86400} />
          </Field>
        </div>
        <Toggle k="notify.linearbNew" d={d} label="Báo khi có comment LinearB mới trên MR của bạn" />
        <Toggle k="notify.agentDone" d={d} label="Báo khi agent sửa xong" />
        <Toggle k="notify.tagPipelineFailed" d={d} label="Báo khi pipeline của tag vừa tạo bị lỗi" />
        <Toggle k="notify.mrReviewNew" d={d} label="Báo khi có MR mới cần bạn review" />
      </section>
      <section class="card card-pad stack-8" aria-labelledby="s-about">
        <h2 id="s-about" class="card-title">
          Thông tin
        </h2>
        <dl class="kv about">
          <dt>Phiên bản</dt>
          <dd>{info ? `TG Dock ${info.version} · ${info.os}` : "…"}</dd>
          <dt>File cấu hình</dt>
          <dd class="mono small">{view.configPath}</dd>
          <dt>File log</dt>
          <dd class="mono small">{view.logPath}</dd>
        </dl>
        <button class="btn secondary small fit" onClick={() => navigate("onboarding")}>
          Mở lại hướng dẫn lần đầu
        </button>
      </section>
    </>
  );
}

