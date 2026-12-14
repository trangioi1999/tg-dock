// ⌘K / Ctrl K: find a task, MR, deploy component, screen or command.

import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { filterPalette, type PaletteItem } from "../lib/palette";
import { shortcut } from "../lib/keys";
import { board, navigate, paletteOpen, refresh, screen, setup, sourcesOf } from "../store";
import { hostWords } from "../lib/mr";
import { openExternal, useAutoFocus } from "./common";
import { toggleTheme, visibleNav } from "./layout";
import { screenAllowed } from "../lib/access";
import { Glyph, type GlyphName } from "./sprite";

/** Ask a screen to show one item (task key, MR, component). */
export function focusItem(kind: "task" | "mr" | "deploy" | "review", id: string): void {
  sessionStorage.setItem(`tg-dock.focus.${kind}`, id);
  window.dispatchEvent(new CustomEvent("tg-dock:focus", { detail: { kind, id } }));
}

const GROUP_GLYPH: Record<string, GlyphName> = { Tasks: "jira", "Merge requests": "lab", Deploy: "rocket" };

function buildItems(): { items: PaletteItem[]; run: Map<string, () => void>; glyph: Map<string, GlyphName> } {
  const run = new Map<string, () => void>();
  const glyph = new Map<string, GlyphName>();
  const items: PaletteItem[] = [];
  const add = (item: PaletteItem, action: () => void, g?: GlyphName) => {
    items.push(item);
    run.set(item.id, action);
    if (g) glyph.set(item.id, g);
  };
  visibleNav().forEach((n, i) => add({ id: `screen:${n.id}`, group: "Screens", title: n.label, hint: n.id === "settings" ? shortcut(",") : i < 6 ? shortcut(String(i + 1)) : undefined }, () => navigate(n.id), n.glyph));
  if (screenAllowed("deploy", setup.value)) add({ id: "cmd:tag", group: "Commands", title: "Create deploy tag", keywords: "deploy tag release" }, () => navigate("deploy"), "rocket");
  if (screenAllowed("review", setup.value)) add({ id: "cmd:fix", group: "Commands", title: "Fix LinearB comments with AI", keywords: "linearb agent claude kiro" }, () => navigate("review"), "bot");
  add({ id: "cmd:refresh", group: "Commands", title: "Refresh this screen", hint: shortcut("R"), keywords: "refresh reload sync" }, () => void refresh(sourcesOf(screen.value)));
  add({ id: "cmd:theme", group: "Commands", title: "Switch light or dark", keywords: "theme dark light appearance" }, toggleTheme);
  add({ id: "cmd:guide", group: "Commands", title: "Run first-run guide", keywords: "setup onboarding welcome" }, () => navigate("onboarding"));
  const b = board.value;
  for (const t of Object.values(b?.jira.data?.issues ?? {})) {
    if (!t) continue;
    add({ id: `task:${t.key}`, group: "Tasks", code: t.key, title: t.title, hint: t.status }, () => {
      navigate("tasks");
      focusItem("task", t.key);
    });
  }
  const mrs = b?.mr.data ? [...b.mr.data.review, ...b.mr.data.assigned, ...b.mr.data.created] : (b?.gitlab.data?.mergeRequests ?? []);
  const seen = new Set<string>();
  for (const m of mrs) {
    const id = `mr:${m.projectId}:${m.iid}`;
    if (seen.has(id)) continue;
    seen.add(id);
    add({ id, group: "Merge requests", code: hostWords(m.source).ref(m.iid), title: m.title, hint: m.author?.name ?? m.reference }, () => {
      if (b?.mr.data) {
        navigate("mr");
        focusItem("mr", `${m.projectId}:${m.iid}`);
      } else void openExternal(m.url);
    });
  }
  for (const c of b?.deploy.data?.components ?? []) {
    add({ id: `deploy:${c.name}`, group: "Deploy", title: c.name, hint: c.latestTag ?? c.project }, () => {
      navigate("deploy");
      focusItem("deploy", c.name);
    });
  }
  return { items, run, glyph };
}

const MoonIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);
const BoltIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="#f79009" aria-hidden="true">
    <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
  </svg>
);
const RefreshIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </svg>
);

export function Palette() {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useAutoFocus<HTMLInputElement>();
  const { items, run, glyph } = useMemo(buildItems, [board.value]);
  const shown = useMemo(() => filterPalette(items, query), [items, query]);
  const close = () => (paletteOpen.value = false);
  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    close();
    run.get(item.id)?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  let lastGroup = "";
  return (
    <div class="pal-bg" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="pal" role="dialog" aria-modal="true" aria-label="Command palette">
        <label class="pal-in">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            placeholder="Search tasks, MRs, commands…"
            aria-label="Search"
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <kbd>esc</kbd>
        </label>
        <div class="pal-list" role="listbox">
          {shown.length === 0 && <div class="pal-empty">Nothing matches</div>}
          {shown.map((item, i) => {
            const head = item.group !== lastGroup ? <div class="pal-g">{item.group}</div> : null;
            lastGroup = item.group;
            const g = glyph.get(item.id) ?? GROUP_GLYPH[item.group];
            return (
              <Fragment key={item.id}>
                {head}
                <button
                  role="option"
                  aria-selected={i === active}
                  class={`pal-i ${i === active ? "sel" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  <span class="ico">{g ? <Glyph name={g} size={16} /> : item.id === "cmd:theme" ? <MoonIcon /> : item.id === "cmd:guide" ? <BoltIcon /> : <RefreshIcon />}</span>
                  <span class="tx">
                    {item.code && <span class="code">{item.code}</span>} {item.title}
                    {item.hint && <small>{item.hint}</small>}
                  </span>
                </button>
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}
