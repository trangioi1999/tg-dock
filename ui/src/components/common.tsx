// Shared building blocks: state boxes (loading, missing settings, error, empty), badges, buttons.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { MissingItem } from "../bindings/MissingItem";
import type { PipelineRef } from "../bindings/PipelineRef";
import type { PipelineStatus } from "../bindings/PipelineStatus";
import type { SourceState } from "../bindings/SourceState";
import type { StatusCategory } from "../bindings/StatusCategory";
import type { UiError } from "../bindings/UiError";
import { relativeTime } from "../lib/format";
import { navigate, toast } from "../store";
import { Icon, type IconName } from "./icons";

export async function openExternal(url: string): Promise<void> {
  try {
    await api.openUrl(url);
  } catch (e) {
    // Links outside the configured Jira / GitLab hosts are not opened: copy them instead.
    await copyText(url, false);
    toast(`${asUiError(e).message} Đã copy link: ${url}`, "info", 6000);
  }
}

export async function copyText(text: string, announce = true): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    if (announce) toast("Đã copy", "ok", 1500);
  } catch {
    toast("Không copy được", "error");
  }
}

export function goSettings(tab?: string): void {
  if (tab) sessionStorage.setItem("tg-dock.settingsTab", tab);
  navigate("settings");
}

export function SetupBox(props: { title: string; missing: MissingItem[] }) {
  return (
    <div class="card setup">
      <p class="setup-title">{props.title}</p>
      <p class="muted small">Cần thêm vài thông tin trước khi tải dữ liệu.</p>
      <ul class="setup-list">
        {props.missing.map((item) => (
          <li key={item.id}>
            <Icon name="circle" class="muted" />
            <span class="grow">
              {item.label} <span class="muted">— chưa đặt</span>
            </span>
            {item.action === "openSettings" ? (
              <button class="btn secondary" onClick={() => goSettings(item.id.split(".")[0])}>
                Mở Cài đặt
              </button>
            ) : (
              <button class="btn" onClick={() => goSettings(item.action === "setJiraToken" ? "jira" : "gitlab")}>
                Nhập token
              </button>
            )}
          </li>
        ))}
      </ul>
      <p class="muted small">Token được lưu trong Keychain / Credential Manager, không nằm trong file cấu hình.</p>
    </div>
  );
}

export function ErrorBox(props: { error: UiError; onRetry?: () => void; tokenTab?: "jira" | "gitlab" }) {
  const { error } = props;
  const tokenProblem = error.kind === "auth" || error.kind === "forbidden";
  return (
    <div class="alert" role="alert">
      <Icon name="cross" size={18} class="error-fg" />
      <div class="grow">
        <p class="alert-title">{error.message}</p>
        <div class="row-actions">
          {tokenProblem && props.tokenTab && (
            <button class="btn" onClick={() => goSettings(props.tokenTab)}>
              Nhập lại token
            </button>
          )}
          {(error.kind === "notFound" || error.kind === "config") && (
            <button class="btn secondary" onClick={() => goSettings()}>
              Mở Cài đặt
            </button>
          )}
          {props.onRetry && (
            <button class="btn secondary" onClick={props.onRetry}>
              Thử lại
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyBox(props: { icon?: IconName; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <Icon name={props.icon ?? "inbox"} size={28} class="muted" />
      <p class="empty-title">{props.title}</p>
      {props.children}
    </div>
  );
}

export function Skeleton({ rows = 5, label }: { rows?: number; label: string }) {
  return (
    <div class="list" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div class="skeleton-row" key={i}>
          <div class="skel" style={{ width: "16px", height: "16px" }} />
          <div class="grow stack-8">
            <div class="skel" style={{ height: "12px", width: `${[70, 55, 80, 62, 48][i % 5]}%` }} />
            <div class="skel" style={{ height: "10px", width: "40%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The four shared states of a source (§8.5): loading skeleton, missing settings, error, then the
 * content once data is there (stale data stays visible while reloading).
 */
export function SourceView<T>(props: {
  state: SourceState<T> | undefined;
  title: string;
  tokenTab?: "jira" | "gitlab";
  onRetry: () => void;
  children: (data: T) => ComponentChildren;
}) {
  const s = props.state;
  if (!s || s.status === "idle" || (s.status === "loading" && s.data === undefined)) return <Skeleton label={`Đang tải ${props.title}`} />;
  if (s.status === "unconfigured") return <SetupBox title={props.title} missing={s.missing ?? []} />;
  if (s.status === "error") return <ErrorBox error={s.error!} onRetry={props.onRetry} tokenTab={props.tokenTab} />;
  return <>{props.children(s.data as T)}</>;
}

const CATEGORY_LABEL: Record<StatusCategory, string> = {
  todo: "Cần làm",
  inprogress: "Đang làm",
  done: "Xong",
  unknown: "Khác",
};

export function StatusBadge({ status, category }: { status: string; category: StatusCategory }) {
  return (
    <span class={`badge cat-${category}`} title={CATEGORY_LABEL[category]}>
      {status || CATEGORY_LABEL[category]}
    </span>
  );
}

const PIPELINE: Record<PipelineStatus | "none", { icon: IconName; label: string }> = {
  success: { icon: "check", label: "Pipeline đạt" },
  failed: { icon: "cross", label: "Pipeline lỗi" },
  running: { icon: "running", label: "Đang chạy" },
  pending: { icon: "clock", label: "Đang chờ" },
  canceled: { icon: "slash", label: "Đã hủy" },
  skipped: { icon: "slash", label: "Bỏ qua" },
  manual: { icon: "play", label: "Chờ chạy tay" },
  unknown: { icon: "dashed", label: "Không rõ" },
  none: { icon: "dashed", label: "Chưa có pipeline" },
};

export function pipelineMeta(status: PipelineStatus | "none"): { icon: IconName; label: string } {
  return PIPELINE[status];
}

export function PipelineBadge({ pipeline }: { pipeline?: PipelineRef }) {
  const key = pipeline?.status ?? "none";
  const { icon, label } = PIPELINE[key];
  return (
    <span class={`pipeline p-${key}`} title={pipeline?.rawStatus}>
      <Icon name={icon} size={13} />
      {label}
    </span>
  );
}

export function IconButton(props: { icon: IconName; label: string; title?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button class="icon-btn" title={props.title ?? props.label} aria-label={props.label} onClick={props.onClick} disabled={props.disabled}>
      <Icon name={props.icon} size={15} />
    </button>
  );
}

export function Avatar({ name, url, size = 22 }: { name: string; url?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px` };
  if (url && !broken) return <img class="avatar" src={url} alt="" style={style} onError={() => setBroken(true)} />;
  return (
    <span class="avatar" style={style} aria-hidden="true">
      {(name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Re-render every `ms` (relative times). */
export function useTick(ms = 30_000): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return n;
}

export function Ago({ iso }: { iso?: string }) {
  useTick();
  return <>{iso ? relativeTime(iso) : ""}</>;
}

/** Whether a CSS media query matches. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/** useState kept in localStorage under `tg-dock.<key>`. */
export function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const storageKey = `tg-dock.${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(storageKey, JSON.stringify(v));
    } catch {
      /* storage full or disabled: keep it in memory */
    }
  };
  return [value, set];
}

/** Calls `onFocus` with the id the palette asked to show (now, or when it is asked later). */
export function useFocusRequest(kind: "task" | "mr" | "deploy" | "review", onFocus: (id: string) => void): void {
  useEffect(() => {
    const key = `tg-dock.focus.${kind}`;
    const pending = sessionStorage.getItem(key);
    if (pending) {
      sessionStorage.removeItem(key);
      onFocus(pending);
    }
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<{ kind: string; id: string }>).detail;
      if (detail.kind !== kind) return;
      sessionStorage.removeItem(key);
      onFocus(detail.id);
    };
    window.addEventListener("tg-dock:focus", listener);
    return () => window.removeEventListener("tg-dock:focus", listener);
  }, [kind]);
}
