// App frame after the design prototype: sidebar, top bar, dock, page header, tabs, dialogs, toasts.

import { avatarSrc } from "../lib/avatar";
import { Fragment, type ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SourceId } from "../bindings/SourceId";
import type { SourceState } from "../bindings/SourceState";
import { formatFte, relativeTime } from "../lib/format";
import { shortcut } from "../lib/keys";
import { board, navigate, paletteOpen, railCounts, refresh, resolvedTheme, screen, settings, setup, sourcesOf, toasts, patchSettings, visibleScreens, type Screen } from "../store";
import { mrLabel, notificationsShown, sourceAllowed } from "../lib/access";
import { useTick } from "./common";
import { BellButton } from "./Notifications";
import { Glyph, type GlyphName } from "./sprite";
import { setSideCollapsed, sideCollapsed } from "../prefs";

export const NAV: { id: Exclude<Screen, "onboarding">; label: string; glyph: GlyphName }[] = [
  { id: "home", label: "Home", glyph: "home" },
  { id: "tasks", label: "Tasks", glyph: "jira" },
  { id: "mr", label: "Merge requests", glyph: "lab" },
  { id: "sprint", label: "Sprint", glyph: "chart" },
  { id: "deploy", label: "Deploy", glyph: "rocket" },
  { id: "crs", label: "CRs", glyph: "cr" },
  { id: "releases", label: "Releases", glyph: "release" },
  { id: "review", label: "Review LinearB", glyph: "bot" },
  { id: "settings", label: "Settings", glyph: "gear" },
];

/** Counts that ask for attention get the blue badge. */
const HOT: Partial<Record<Screen, boolean>> = { mr: true, deploy: true };

/** The sidebar and dock entries that show with the current setup. */
export function visibleNav(): typeof NAV {
  const shown = visibleScreens.value;
  const mr = mrLabel(settings.value?.config.gitHost);
  return NAV.filter((n) => shown.includes(n.id)).map((n) => (n.id === "mr" ? { ...n, label: mr } : n));
}

export function toggleTheme(): void {
  void patchSettings({ "ui.theme": resolvedTheme.value === "dark" ? "light" : "dark" });
}

/** The newest update time across every source, and whether any source failed. */
function syncState(): { latest?: string; error: boolean; loading: boolean } {
  const b = board.value;
  if (!b) return { error: false, loading: true };
  const states = (["jira", "gitlab", "mr", "sprint", "deploy", "linearb"] as SourceId[]).filter((s) => sourceAllowed(s, setup.value)).map((s) => b[s] as SourceState<unknown>);
  const latest = states
    .map((s) => s.updatedAt)
    .filter((x): x is string => !!x)
    .sort()
    .pop();
  return { latest, error: states.some((s) => s.status === "error"), loading: states.some((s) => s.status === "loading") };
}

/** Me, as GitLab knows me: name, username and avatar (from the MR lists). */
export function me(): { name?: string; username?: string; avatarUrl?: string } {
  const lists = board.value?.mr.data;
  if (!lists) return {};
  if (lists.meUser) return { name: lists.meUser.name, username: lists.meUser.username, avatarUrl: lists.meUser.avatarUrl };
  for (const m of [...lists.review, ...lists.assigned, ...lists.created]) {
    const u = [m.author, ...m.reviewers].find((x) => x?.username === lists.me);
    if (u) return { name: u.name, username: u.username, avatarUrl: u.avatarUrl };
  }
  return { username: lists.me };
}

/** The sidebar avatar: the GitLab picture, or the first letter when there is none (or it fails). */
function MeAvatar({ name, url }: { name: string; url?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (url && broken !== url) return <img class="avatar" src={avatarSrc(url, 40)} alt="" decoding="async" onError={() => setBroken(url)} />;
  return <div class="avatar">{name.slice(0, 1).toUpperCase()}</div>;
}

export function Side({ onMenu }: { onMenu: () => void }) {
  useTick();
  const counts = railCounts.value;
  const current = screen.value;
  const who = me();
  const s = settings.value;
  const sync = syncState();
  const connected = [s?.setup.jira && "Jira", s?.setup.gitlab && "GitLab", s?.setup.github && "GitHub"].filter(Boolean).join(" · ");
  const mini = sideCollapsed.value;
  return (
    <>
    <aside class="side" data-tauri-drag-region>
      <div class="brand" data-tauri-drag-region>
        <img src="/logo.svg" alt="" />
        <div class="brand-t">
          <b>TG Dock</b>
          <small>Developer Workflow Hub</small>
        </div>
      </div>
      {visibleNav().map((n) => {
        const c = counts[n.id];
        return (
          <button
            key={n.id}
            class={`nav ${current === n.id ? "on" : ""}`}
            aria-current={current === n.id ? "page" : undefined}
            aria-label={mini ? (c ? `${n.label}, ${c}` : n.label) : undefined}
            title={mini ? n.label : undefined}
            onClick={() => navigate(n.id)}
          >
            <span class="ico">
              <Glyph name={n.glyph} size={20} />
            </span>
            <span class="lb">{n.label}</span>
            {c ? <span class={`n ${HOT[n.id] ? "hot" : ""}`}>{c}</span> : null}
          </button>
        );
      })}
      <div class="grow" />
      <button class="me" onClick={onMenu} aria-haspopup="menu" title={mini ? (who.name ?? who.username ?? "Account") : undefined}>
        <MeAvatar name={who.name ?? who.username ?? "?"} url={who.avatarUrl} />
        <div class="me-t" style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
          <b class="ellipsis">{who.name ?? who.username ?? "TG Dock"}</b>
          {/* The name comes from GitLab: with Jira only there is none, but Jira is signed in. */}
          <small>{who.username ? `@${who.username}` : setup.value.jira ? "Jira" : "Not signed in"}</small>
        </div>
        <svg class="me-c" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#667085" stroke-width="2" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <div class={`conn ${sync.error ? "bad" : connected ? "" : "off"}`} title={mini ? (sync.error ? "Some sources failed to sync" : connected ? `Connected to ${connected}` : "Not connected yet") : undefined}>
        <span class="dot" />
        <span class="conn-t">
          {sync.error ? "Some sources failed to sync" : connected ? `Connected to ${connected}` : "Not connected yet"}
          {sync.latest && (
            <>
              <br />
              <span class="conn-sub">synced {relativeTime(sync.latest)}</span>
            </>
          )}
        </span>
      </div>
    </aside>
    {/* A round handle in the middle of the sidebar's edge; it shows while the pointer is over the sidebar. */}
    <button
      class="side-fold"
      aria-label={mini ? "Expand sidebar" : "Collapse sidebar"}
      title={mini ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
      aria-expanded={!mini}
      onClick={() => setSideCollapsed(!mini)}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={mini ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} />
      </svg>
    </button>
    </>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    <div class="clock" title="Time on this machine">
      <b>
        {p(now.getHours())}:{p(now.getMinutes())}
      </b>
      <small>{now.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</small>
    </div>
  );
}

export function Top() {
  useTick();
  const sync = syncState();
  const loading = sync.loading;
  const current = screen.value;
  return (
    <div class="top" data-tauri-drag-region>
      <div class="top-l">
        <span class={`dot ${sync.error ? "err" : loading ? "load" : ""}`} />
        {loading ? "Syncing…" : sync.error ? "Sync failed for some sources" : sync.latest ? `Synced ${relativeTime(sync.latest)}` : "Not synced yet"}
      </div>
      <button class="search" onClick={() => (paletteOpen.value = true)} aria-label="Search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <span>Search tasks, MRs, commands…</span>
        <kbd>{shortcut("K")}</kbd>
      </button>
      <div class="top-r">
        <Clock />
        <button class="iconbtn" aria-label="Refresh" title={`Refresh (${shortcut("R")})`} disabled={loading} onClick={() => void refresh(sourcesOf(current))}>
          <svg class={loading ? "spin" : ""} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
          </svg>
        </button>
        <button class="iconbtn" aria-label="Switch light or dark" title="Switch light or dark" onClick={toggleTheme}>
          <svg class="theme-light-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
          <svg class="theme-dark-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          </svg>
        </button>
        {notificationsShown(setup.value) && <BellButton />}
      </div>
    </div>
  );
}

export function Dock() {
  const counts = railCounts.value;
  const current = screen.value;
  const sprint = board.value?.sprint.data;
  const tip: Partial<Record<Screen, string>> = {
    tasks: counts.tasks ? `${counts.tasks} tasks` : undefined,
    mr: counts.mr ? `${counts.mr} to review` : undefined,
    sprint: sprint ? `FTE ${formatFte(sprint.totals.fteToDate)}` : undefined,
    deploy: counts.deploy ? `${counts.deploy} waiting for you` : undefined,
    review: counts.review ? `${counts.review} comments` : undefined,
  };
  return (
    <nav class="dock" aria-label="Dock">
      {visibleNav().map((n) => (
        <Fragment key={n.id}>
          {n.id === "settings" && <span class="sep" />}
          <button class={`dk ${current === n.id ? "on" : ""}`} aria-label={n.label} onClick={() => navigate(n.id)}>
            <Glyph name={n.glyph} size={n.id === "sprint" ? 32 : 34} />
            {HOT[n.id] && counts[n.id] ? <span class="cnt">{counts[n.id]}</span> : null}
            <span class="tip">
              <b>{n.id === "sprint" && sprint ? sprint.sprint.name : n.label}</b>
              {tip[n.id] ? ` · ${tip[n.id]}` : ""}
            </span>
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

/** A screen's scrolling area and its page header. `pane`: header and the left list stay put. */
export function Page(props: { title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; pane?: boolean; class?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.pane) return;
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const h = el.querySelector<HTMLElement>(".page-h")?.offsetHeight ?? 96;
      el.style.setProperty("--ph", `${h}px`);
      el.style.setProperty("--lh", `${el.clientHeight - h - 16 - 120}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.pane]);
  return (
    <div ref={ref} class={`scroll screen ${props.pane ? "pane" : ""} ${props.class ?? ""}`}>
      <div class="page-h">
        <div>
          <h1>{props.title}</h1>
          {props.sub && <p>{props.sub}</p>}
        </div>
        <div class="grow" />
        {props.right && <div class="right">{props.right}</div>}
      </div>
      {props.children}
    </div>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: TabDef<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div class="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} class={`tab ${t.id === value ? "on" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && <span class="c">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div class="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} class={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/** Modal dialog: Esc and the backdrop close it; focus moves inside. */
export function Dialog(props: { title: ComponentChildren; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; size?: "sm" | "wide"; role?: "dialog" | "alertdialog" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("[data-autofocus], input, textarea, .dlg-f .btn:last-child")?.focus();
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
  // Drawn over the whole app window, not just the panel that opened it (a card's backdrop-filter or
  // animation would otherwise make it the backdrop's box).
  const host = (typeof document !== "undefined" && document.querySelector(".window")) || document.body;
  return createPortal(
    <div class="dlg-bg" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class={`dlg ${props.size ?? ""}`} role={props.role ?? "dialog"} aria-modal="true" ref={ref}>
        <div class="dlg-h">
          <h2>{props.title}</h2>
          <button class="ibtn" aria-label="Close" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </div>
        <div class="dlg-b">{props.children}</div>
        {props.footer && <div class="dlg-f">{props.footer}</div>}
      </div>
    </div>,
    host,
  );
}

/** "Remove X?" with one sentence on what happens; the action button says the verb only. */
export function ConfirmDialog(props: { title: string; body: ComponentChildren; action: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog
      title={props.title}
      size="sm"
      role="alertdialog"
      onClose={props.onClose}
      footer={
        <>
          <button class="btn ghost sm" onClick={props.onClose}>
            Cancel
          </button>
          <button class={`btn sm ${props.danger ? "red" : ""}`} data-autofocus onClick={props.onConfirm}>
            {props.action}
          </button>
        </>
      }
    >
      <div class="del-b">
        {props.danger && (
          <span class="del-i">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#e5372b" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
            </svg>
          </span>
        )}
        <p>{props.body}</p>
      </div>
    </Dialog>
  );
}

export function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class={`toast show ${t.kind}`} role="status">
          {t.kind === "error" ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ff8f86" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5fe3a1" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          )}
          {t.text}
        </div>
      ))}
    </div>
  );
}

export type { Screen };
