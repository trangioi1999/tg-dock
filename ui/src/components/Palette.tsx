// ⌘K / Ctrl K: find a task, MR, deploy component, screen or command.

import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { filterPalette, type PaletteItem } from "../lib/palette";
import { shortcut } from "../lib/keys";
import { board, navigate, paletteOpen, patchSettings, refresh, resolvedTheme, screen, SCREENS, sourcesOf } from "../store";
import { openExternal } from "./common";
import { Icon } from "./icons";

/** Ask a screen to show one item (task key, MR, component). */
export function focusItem(kind: "task" | "mr" | "deploy" | "review", id: string): void {
  sessionStorage.setItem(`tg-dock.focus.${kind}`, id);
  window.dispatchEvent(new CustomEvent("tg-dock:focus", { detail: { kind, id } }));
}

function buildItems(): { items: PaletteItem[]; run: Map<string, () => void> } {
  const run = new Map<string, () => void>();
  const items: PaletteItem[] = [];
  const add = (item: PaletteItem, action: () => void) => {
    items.push(item);
    run.set(item.id, action);
  };
  SCREENS.forEach((s, i) => add({ id: `screen:${s.id}`, group: "Màn hình", title: s.label, hint: shortcut(String(i + 1)) }, () => navigate(s.id)));
  add({ id: "screen:settings", group: "Màn hình", title: "Cài đặt", keywords: "settings" }, () => navigate("settings"));
  add({ id: "cmd:refresh", group: "Lệnh", title: "Làm mới màn hiện tại", hint: shortcut("R"), keywords: "refresh reload tai lai" }, () => void refresh(sourcesOf(screen.value)));
  add({ id: "cmd:theme", group: "Lệnh", title: resolvedTheme.value === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối", keywords: "theme dark light toi sang" }, () =>
    void patchSettings({ "ui.theme": resolvedTheme.value === "dark" ? "light" : "dark" }),
  );
  const b = board.value;
  for (const t of Object.values(b?.jira.data?.issues ?? {})) {
    if (!t) continue;
    add({ id: `task:${t.key}`, group: "Task", code: t.key, title: t.title, hint: t.status }, () => {
      navigate("tasks");
      focusItem("task", t.key);
    });
  }
  const mrs = b?.mr.data ? [...b.mr.data.review, ...b.mr.data.assigned, ...b.mr.data.created] : (b?.gitlab.data?.mergeRequests ?? []);
  for (const m of mrs) {
    add({ id: `mr:${m.projectId}:${m.iid}`, group: "Merge Request", code: `!${m.iid}`, title: m.title, hint: m.reference }, () => {
      if (b?.mr.data) {
        navigate("mr");
        focusItem("mr", `${m.projectId}:${m.iid}`);
      } else void openExternal(m.url);
    });
  }
  for (const c of b?.deploy.data?.components ?? []) {
    add({ id: `deploy:${c.name}`, group: "Deploy", title: c.name, hint: c.project, code: c.latestTag ?? undefined }, () => {
      navigate("deploy");
      focusItem("deploy", c.name);
    });
  }
  return { items, run };
}

export function Palette() {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { items, run } = useMemo(buildItems, [board.value]);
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
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label="Bảng lệnh">
        <div class="palette-input">
          <Icon name="search" size={16} class="muted" />
          <input
            autoFocus
            value={query}
            placeholder="Tìm task, MR, thành phần deploy, lệnh…"
            aria-label="Tìm"
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <kbd>Esc</kbd>
        </div>
        <ul class="palette-list" role="listbox">
          {shown.length === 0 && <li class="empty small">Không tìm thấy gì.</li>}
          {shown.map((item, i) => {
            const head = item.group !== lastGroup ? <li class="palette-group">{item.group}</li> : null;
            lastGroup = item.group;
            return (
              <Fragment key={item.id}>
                {head}
                <li
                  role="option"
                  aria-selected={i === active}
                  class={`palette-item ${i === active ? "active" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  {item.code && <span class="mono muted">{item.code}</span>}
                  <span class="grow ellipsis">{item.title}</span>
                  {item.hint && <span class="small muted ellipsis">{item.hint}</span>}
                </li>
              </Fragment>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
