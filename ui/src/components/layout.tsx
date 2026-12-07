// App frame: rail, two-row header (title + tabs), sync pill, tabs, dialogs and toasts.

import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { SourceId } from "../bindings/SourceId";
import type { SourceState } from "../bindings/SourceState";
import { formatFte, relativeTime } from "../lib/format";
import { shortcut } from "../lib/keys";
import { board, navigate, paletteOpen, railCounts, screen, SCREENS, toasts, type Screen } from "../store";
import { useTick } from "./common";
import { Icon, type IconName } from "./icons";

const RAIL_ICON: Record<string, IconName> = { tasks: "list", mr: "merge", sprint: "chart", deploy: "rocket", review: "bot" };

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#15171C" />
      <rect x="6" y="6" width="9" height="9" rx="2" fill="#2F6BFF" />
      <rect x="17" y="6" width="9" height="9" rx="2" fill="#E2621F" />
      <rect x="6" y="17" width="9" height="9" rx="2" fill="#0E8F86" />
      <rect x="17" y="17" width="9" height="9" rx="2" fill="#12A06A" />
    </svg>
  );
}

export function Rail() {
  const counts = railCounts.value;
  const current = screen.value;
  return (
    <nav class="rail" aria-label="Màn hình">
      <div class="rail-brand" data-tauri-drag-region>
        <Logo />
        <span class="rail-name">TG Dock</span>
      </div>
      <button class="rail-search" onClick={() => (paletteOpen.value = true)}>
        <Icon name="search" size={14} />
        <span class="grow min0 ellipsis">Tìm task, MR, lệnh…</span>
        <kbd>{shortcut("K")}</kbd>
      </button>
      <ul class="rail-list">
        {SCREENS.map((s, i) => (
          <li key={s.id}>
            <button
              class={`rail-item ${current === s.id ? "active" : ""}`}
              style={{ "--rail-color": `var(--tp-rail-${s.id})` }}
              aria-current={current === s.id ? "page" : undefined}
              title={`${s.label} (${shortcut(String(i + 1))})`}
              onClick={() => navigate(s.id)}
            >
              <Icon name={RAIL_ICON[s.id]} size={16} class="rail-icon" />
              <span class="grow">{s.label}</span>
              {counts[s.id] ? <span class="rail-count">{counts[s.id]}</span> : null}
            </button>
          </li>
        ))}
        <li class="rail-sep" />
        <li>
          <button class={`rail-item ${current === "settings" ? "active" : ""}`} onClick={() => navigate("settings")}>
            <Icon name="gear" size={16} class="rail-icon" />
            <span class="grow">Cài đặt</span>
          </button>
        </li>
      </ul>
      <span class="grow" />
      <RailFooter />
    </nav>
  );
}

function RailFooter() {
  useTick();
  const b = board.value;
  const sprint = b?.sprint.data;
  const today = sprint?.days.find((d) => d.isToday);
  const latest = b
    ? (["jira", "gitlab", "mr", "sprint", "deploy", "linearb"] as SourceId[])
        .map((s) => (b[s] as SourceState<unknown>).updatedAt)
        .filter((x): x is string => !!x)
        .sort()
        .pop()
    : undefined;
  return (
    <div class="rail-footer">
      {sprint && today && (
        <div class="card rail-today">
          <div class="row">
            <span class="grow muted">Hôm nay</span>
            <strong>
              {today.hours.toLocaleString("vi-VN")}h / {sprint.hoursPerDay}h
            </strong>
          </div>
          <div class="bar">
            <span style={{ width: `${Math.min(100, (today.hours / sprint.hoursPerDay) * 100)}%` }} />
          </div>
          <div class="row">
            <span class="grow muted">FTE sprint</span>
            <strong>{formatFte(sprint.totals.fteToDate)}</strong>
          </div>
        </div>
      )}
      <p class="rail-sync small muted">
        <span class={`dot ${latest ? "dot-ok" : "dot-off"}`} /> {latest ? `Đồng bộ ${relativeTime(latest)}` : "Chưa đồng bộ"}
      </p>
    </div>
  );
}

/** Where a set of sources stands: loading, error, or the oldest update time. */
export function SyncPill({ sources, onRefresh }: { sources: SourceId[]; onRefresh: () => void }) {
  useTick();
  const b = board.value;
  const states = b ? sources.map((s) => b[s] as SourceState<unknown>) : [];
  const loading = states.some((s) => s.status === "loading");
  const error = states.some((s) => s.status === "error");
  const times = states.map((s) => s.updatedAt).filter((x): x is string => !!x).sort();
  const text = loading ? "Đang đồng bộ…" : error ? "Lỗi đồng bộ" : times.length ? `Đã đồng bộ ${relativeTime(times[0])}` : "Chưa đồng bộ";
  return (
    <div class="sync">
      <span class={`sync-pill ${error ? "err" : ""}`} role="status">
        <span class={`dot ${loading ? "dot-load" : error ? "dot-err" : times.length ? "dot-ok" : "dot-off"}`} />
        {text}
      </span>
      <button class="icon-btn bordered" title={`Làm mới (${shortcut("R")})`} aria-label="Làm mới" onClick={onRefresh} disabled={loading}>
        <Icon name="refresh" size={15} class={loading ? "spin" : ""} />
      </button>
    </div>
  );
}

export function Header(props: { title: string; subtitle?: ComponentChildren; right?: ComponentChildren; tabs?: ComponentChildren; tabsRight?: ComponentChildren }) {
  return (
    <header class="header">
      <div class="header-top" data-tauri-drag-region>
        <div class="grow min0">
          <h1>{props.title}</h1>
          {props.subtitle && <p class="header-sub">{props.subtitle}</p>}
        </div>
        {props.right}
      </div>
      {(props.tabs || props.tabsRight) && (
        <div class="header-tabs">
          <div class="grow min0">{props.tabs}</div>
          {props.tabsRight}
        </div>
      )}
    </header>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  count?: number;
  tone?: "warn" | "accent";
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: TabDef<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div class="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} class={`tab ${t.id === value ? "active" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && <span class={`tab-count ${t.tone ?? ""}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string; icon?: IconName }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div class="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} class={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Modal dialog: Esc and the backdrop close it; focus moves inside. */
export function Dialog(props: { title: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, textarea, button.btn")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, []);
  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class={`dialog ${props.wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={props.title} ref={ref}>
        <div class="dialog-head">
          <h2>{props.title}</h2>
          <button class="icon-btn" aria-label="Đóng" onClick={props.onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div class="dialog-body">{props.children}</div>
        {props.footer && <div class="dialog-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

export function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          <Icon name={t.kind === "error" ? "cross" : t.kind === "ok" ? "check" : "circle"} size={14} />
          {t.text}
        </div>
      ))}
    </div>
  );
}

export type { Screen };
