// The Windows notification window: TG Dock's own cards in the bottom-right corner of the screen.
// Rust queues the notices (desktop_notify.rs) and pings this window, which takes them, draws at
// most three and tells Rust how tall it is, so the window covers the cards only.

import "../styles/notify.css";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";
import type { DesktopNotice } from "../bindings/DesktopNotice";
import { on } from "../events";
import { addCards, ageLabel, look, shownCards, tick, type Card, type Icon } from "../lib/desktopNotices";
import { loadSettings, resolvedTheme } from "../store";

const PATHS: Record<Icon, string> = {
  lab: "M8 13.5 2.5 9.3l1.4-6 2 4.6h4.2l2-4.6 1.4 6z",
  check: "M3.5 8.5l3 3 6-7",
  chat: "M3 3.5h10v7H7l-3 2.5v-2.5H3z",
  bot: "M3 5h10v8H3zM8 2.5V5M6 9h.01M10 9h.01",
  alert: "M8 2.5 1.8 13h12.4zM8 6.5v3M8 11.5h.01",
  rocket: "M9.5 2.5c2 0 4 2 4 4L9 11 5 7zM5 7l-2 .5-.5 2L5 9M9 11l-.5 2-2 .5L7 11",
  play: "M5.5 3.5v9l7-4.5z",
  download: "M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10",
};

function Glyph({ icon }: { icon: Icon }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={PATHS[icon]} />
    </svg>
  );
}

const TICK_MS = 250;

export function DesktopNotices() {
  const [cards, setCards] = useState<Card[]>([]);
  const [now, setNow] = useState(Date.now());
  const hovered = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  // Theme as in the app; the window has no background of its own.
  useEffect(() => {
    void loadSettings().catch(() => undefined);
    const take = () =>
      api
        .desktopNoticesTake()
        .then((fresh) => fresh.length && (setNow(Date.now()), setCards((c) => addCards(c, fresh))))
        .catch(() => undefined);
    void take();
    let off: (() => void) | undefined;
    void on("notify://changed", () => void take()).then((u) => (off = u));
    return () => off?.();
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme.value;
  }, [resolvedTheme.value]);

  // Count down while the mouse is away; the clock also refreshes "3 phút". Only while cards show.
  const showing = cards.length > 0;
  useEffect(() => {
    if (!showing) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (!hovered.current) setCards((c) => (c.length ? tick(c, TICK_MS) : c));
    }, TICK_MS);
    return () => clearInterval(t);
  }, [showing]);

  const { shown, more } = shownCards(cards);
  const ids = shown.map((c) => c.notice.id).join(",");

  // Size the window to the cards (0 hides it).
  useLayoutEffect(() => {
    const el = root.current;
    const report = () => void api.desktopNoticesLayout(shown.length && el ? Math.ceil(el.getBoundingClientRect().height) : 0).catch(() => undefined);
    report();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ids, more > 0]);

  const drop = (id: number) => setCards((c) => c.filter((x) => x.notice.id !== id));
  const act = (n: DesktopNotice, button: "web" | null) => {
    drop(n.id);
    void api.desktopNoticeAct(n.id, button).catch(() => undefined);
  };

  return (
    <div
      ref={root}
      class="dn"
      role="region"
      aria-label="TG Dock notifications"
      onMouseEnter={() => (hovered.current = true)}
      onMouseLeave={() => (hovered.current = false)}
    >
      {more > 0 && (
        <button class="dn-more" onClick={() => (setCards([]), void api.desktopNoticesMore().catch(() => undefined))}>
          +{more} thông báo nữa
        </button>
      )}
      {shown.map(({ notice: n }) => {
        const { icon, tone } = look(n.kind);
        return (
          <div key={n.id} class="dn-card" role="button" tabIndex={0} aria-label={`${n.title}. ${n.body}`} onClick={() => act(n, null)} onKeyDown={(e) => e.key === "Enter" && act(n, null)}>
            <div class="dn-hd">
              <span class={`dn-gl ${tone}`}>
                <Glyph icon={icon} />
              </span>
              <span class="dn-src">{n.source}</span>
              <span class="dn-when">· {ageLabel(n.at, now)}</span>
              <span class="grow" />
              <button
                class="dn-x"
                aria-label="Close"
                onClick={(e) => {
                  e.stopPropagation();
                  drop(n.id);
                }}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                </svg>
              </button>
            </div>
            <b class="dn-tt">{n.title}</b>
            {n.body && <span class="dn-by">{n.body}</span>}
            <div class="dn-ft">
              <code>{n.meta ?? ""}</code>
              <button
                class="dn-b pri"
                onClick={(e) => {
                  e.stopPropagation();
                  act(n, null);
                }}
              >
                {n.action}
              </button>
              {n.web && (
                <button
                  class="dn-b"
                  onClick={(e) => {
                    e.stopPropagation();
                    act(n, "web");
                  }}
                >
                  {n.web}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
