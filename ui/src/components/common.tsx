// Shared building blocks: state boxes (loading, missing settings, error, empty), badges, buttons.

import { avatarSrc } from "../lib/avatar";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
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
    toast(`${asUiError(e).message} Link copied: ${url}`, "info", 6000);
  }
}

export async function copyText(text: string, announce = true): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    if (announce) toast("Copied", "ok", 1500);
  } catch {
    toast("Could not copy", "error");
  }
}

export function goSettings(tab?: string): void {
  if (tab) sessionStorage.setItem("tg-dock.settingsTab", tab);
  navigate("settings");
}

export function SetupBox(props: { title: string; missing: MissingItem[] }) {
  return (
    <div class="state-box">
      <h3>{props.title} needs a few settings</h3>
      <p>Add these and TG Dock loads the data.</p>
      <ul>
        {props.missing.map((item) => (
          <li key={item.id}>
            <span class="dot" style={{ background: "#98a2b3", boxShadow: "none" }} />
            <span class="grow">{item.label}</span>
            {item.action === "openSettings" ? (
              <button class="btn ghost sm" onClick={() => goSettings(item.id.split(".")[0])}>
                Open settings
              </button>
            ) : (
              <button class="btn sm" onClick={() => goSettings(item.action === "setJiraToken" ? "jira" : "gitlab")}>
                Add token
              </button>
            )}
          </li>
        ))}
      </ul>
      <p class="small">Tokens live in Keychain / Credential Manager, never in a file.</p>
    </div>
  );
}

export function ErrorBox(props: { error: UiError; onRetry?: () => void; tokenTab?: "jira" | "gitlab" }) {
  const { error } = props;
  const tokenProblem = error.kind === "auth" || error.kind === "forbidden";
  return (
    <div class="state-box err" role="alert">
      <h3>{error.message}</h3>
      <div class="acts">
        {tokenProblem && props.tokenTab && (
          <button class="btn sm" onClick={() => goSettings(props.tokenTab)}>
            Enter the token again
          </button>
        )}
        {(error.kind === "notFound" || error.kind === "config") && (
          <button class="btn ghost sm" onClick={() => goSettings()}>
            Open settings
          </button>
        )}
        {props.onRetry && (
          <button class="btn ghost sm" onClick={props.onRetry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyBox(props: { icon?: IconName; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty-box">
      <Icon name={props.icon ?? "inbox"} size={28} class="muted" />
      <b>{props.title}</b>
      {props.children}
    </div>
  );
}

export function Skeleton({ rows = 5, label }: { rows?: number; label: string }) {
  return (
    <div class="skel-list" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div class="skel-row" key={i}>
          <div class="skel" style={{ width: "36px", height: "36px", borderRadius: "10px" }} />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
            <div class="skel" style={{ height: "12px", width: `${[70, 55, 80, 62, 48][i % 5]}%` }} />
            <div class="skel" style={{ height: "10px", width: "40%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The four shared states of a source: loading skeleton, missing settings, error, then the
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
  if (!s || s.status === "idle" || (s.status === "loading" && s.data === undefined)) return <Skeleton label={`Loading ${props.title}`} />;
  if (s.status === "unconfigured") return <SetupBox title={props.title} missing={s.missing ?? []} />;
  if (s.status === "error") return <ErrorBox error={s.error!} onRetry={props.onRetry} tokenTab={props.tokenTab} />;
  return <>{props.children(s.data as T)}</>;
}

const CATEGORY_LABEL: Record<StatusCategory, string> = {
  todo: "To do",
  inprogress: "In progress",
  done: "Done",
  unknown: "Other",
};

const CATEGORY_PILL: Record<StatusCategory, string> = { todo: "grey", inprogress: "blue", done: "green", unknown: "grey" };

export function StatusBadge({ status, category }: { status: string; category: StatusCategory }) {
  return (
    <span class={`pill ${CATEGORY_PILL[category]}`} title={CATEGORY_LABEL[category]}>
      {status || CATEGORY_LABEL[category]}
    </span>
  );
}

const PIPELINE: Record<PipelineStatus | "none", { icon: IconName; label: string }> = {
  success: { icon: "check", label: "Pipeline passed" },
  failed: { icon: "cross", label: "Pipeline failed" },
  running: { icon: "running", label: "Pipeline running" },
  pending: { icon: "clock", label: "Pending" },
  canceled: { icon: "slash", label: "Cancelled" },
  skipped: { icon: "slash", label: "Skipped" },
  manual: { icon: "play", label: "Manual" },
  unknown: { icon: "dashed", label: "Unknown" },
  none: { icon: "dashed", label: "No pipeline" },
};

export function pipelineMeta(status: PipelineStatus | "none"): { icon: IconName; label: string } {
  return PIPELINE[status];
}

const PIPELINE_PILL: Record<PipelineStatus | "none", string> = { success: "green", failed: "red", running: "blue", pending: "amber", canceled: "grey", skipped: "grey", manual: "violet", unknown: "grey", none: "grey" };

export function PipelineBadge({ pipeline }: { pipeline?: PipelineRef }) {
  const key = pipeline?.status ?? "none";
  return (
    <span class={`pill ${PIPELINE_PILL[key]}`} title={pipeline?.rawStatus}>
      {PIPELINE[key].label}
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

const AV_GRADS = ["#ff8a65,#f2640c", "#5fe3a1,#0e9f6e", "#8fb4ff,#1f5bf0", "#c4b5fd,#6941f5", "#fda4af,#e11d48", "#fcd34d,#d97706", "#67e8f9,#0891b2"];

/** Initials on a gradient picked from the name, or the avatar image. */
export function Avatar({ name, url, size = 32 }: { name: string; url?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.4))}px` };
  if (url && !broken) return <img class="av" src={avatarSrc(url, size)} alt="" width={size} height={size} loading="lazy" decoding="async" style={style} onError={() => setBroken(true)} />;
  const parts = (name || "?").trim().split(/\s+/);
  const initials = (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span class="av" style={{ ...style, background: `linear-gradient(135deg,${AV_GRADS[h % AV_GRADS.length]})` }} aria-hidden="true">
      {initials}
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

/** Focus on mount. The `autofocus` attribute only works once per page load, not in popups opened later. */
export function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
