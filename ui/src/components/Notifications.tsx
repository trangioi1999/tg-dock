// The bell in the top bar and its popover: everything waiting on me (lib/attention), with unread
// dots for the ones I have not opened or marked read yet.

import { computed, signal } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { attentionItems, loadSeen, saveSeen, type AttentionItem, type AttentionKind } from "../lib/attention";
import { relativeTime } from "../lib/format";
import { board, navigate, reviewRuns } from "../store";
import { goSettings } from "./common";
import { focusItem } from "./Palette";
import { Glyph } from "./sprite";

export const notifOpen = signal(false);
const seen = signal<Set<string>>(typeof localStorage !== "undefined" ? loadSeen() : new Set());

export const attention = computed(() => attentionItems(board.value, reviewRuns.value));
export const unreadCount = computed(() => attention.value.filter((x) => !seen.value.has(x.id)).length);

function markSeen(ids: string[]): void {
  const next = new Set(seen.value);
  ids.forEach((id) => next.add(id));
  seen.value = next;
  saveSeen(next, attention.value);
}

/** Opens what the item is about, and counts it as read. */
export function openAttention(x: AttentionItem): void {
  markSeen([x.id]);
  navigate(x.screen);
  if (x.focus) focusItem(x.focus.kind, x.focus.id);
}

const TONE: Record<AttentionKind, string> = { mr: "orange", deployFailed: "red", deployWaiting: "green", linearb: "violet", agentDone: "green" };

function attentionIcon(kind: AttentionKind): JSX.Element {
  return kind === "mr" ? (
      <Glyph name="lab" size={20} />
    ) : kind === "deployWaiting" ? (
      <Glyph name="rocket" size={20} />
    ) : kind === "linearb" ? (
      <Glyph name="bot" size={20} />
    ) : kind === "deployFailed" ? (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e5372b" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
        <path d="M12 8v5M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      </svg>
    ) : (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#12b76a" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    );
}

/** The icon of an item on its tinted square; `cls` is the square's class (`logo` in rows, `ico` in the popover). */
export function AttentionLogo({ kind, cls }: { kind: AttentionKind; cls: string }) {
  return (
    <span class={cls} style={{ background: `var(--${TONE[kind]}-soft)` }}>
      {attentionIcon(kind)}
    </span>
  );
}

/** "20 min", "2 h", "yesterday": the age of an item without the "ago". */
export function age(iso?: string): string {
  return iso ? relativeTime(iso).replace(" ago", "") : "";
}

export function BellButton() {
  const n = unreadCount.value;
  return (
    <button
      class={`iconbtn ${notifOpen.value ? "on" : ""}`}
      aria-label={n ? `Notifications, ${n} unread` : "Notifications"}
      aria-haspopup="dialog"
      aria-expanded={notifOpen.value}
      title="Notifications"
      onClick={() => (notifOpen.value = !notifOpen.value)}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4" />
      </svg>
      {n > 0 && <span class="badge" />}
    </button>
  );
}

export function NotificationsPop() {
  const [only, setOnly] = useState<"all" | "unread">("all");
  const close = () => (notifOpen.value = false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: MouseEvent) => !(e.target as HTMLElement).closest(".notif, .iconbtn[aria-haspopup='dialog']") && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => (window.removeEventListener("keydown", onKey), window.removeEventListener("mousedown", onDown));
  }, []);
  const items = attention.value;
  const unread = unreadCount.value;
  return (
    <div class="pop notif" role="dialog" aria-label="Notifications">
      <div class="notif-h">
        <h2>Notifications</h2>
        <span class="grow" />
        <button class="link-btn" disabled={!unread} onClick={() => markSeen(items.map((x) => x.id))}>
          Mark all read
        </button>
      </div>
      <div class="tabs" role="tablist" aria-label="Show">
        <button role="tab" aria-selected={only === "all"} class={`tab ${only === "all" ? "on" : ""}`} onClick={() => setOnly("all")}>
          All
        </button>
        <button role="tab" aria-selected={only === "unread"} class={`tab ${only === "unread" ? "on" : ""}`} onClick={() => setOnly("unread")}>
          Unread <span class="c">{unread}</span>
        </button>
      </div>
      <div class={`notif-list ${only === "unread" ? "only-unread" : ""}`}>
        {items.map((x) => (
          <button
            key={x.id}
            class={`ntf ${seen.value.has(x.id) ? "" : "unread"}`}
            onClick={() => {
              close();
              openAttention(x);
            }}
          >
            <AttentionLogo kind={x.kind} cls="ico" />
            <span class="tx">
              <b>{x.title}</b>
              <small>{x.sub}</small>
            </span>
            <span class="when">{age(x.at)}</span>
            <span class="ud" />
          </button>
        ))}
        {!items.length && <p class="muted" style={{ padding: "16px", margin: 0 }}>Nothing is waiting on you</p>}
        {items.length > 0 && only === "unread" && !unread && <p class="muted" style={{ padding: "16px", margin: 0 }}>All caught up</p>}
      </div>
      <div class="notif-f">
        <button
          class="link-btn"
          onClick={() => {
            close();
            goSettings("notify");
          }}
        >
          Notification settings
        </button>
        <button class="link-btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}
