// ⌘K palette, ⌘R refresh the current screen, ⌘, settings, ⌘B collapse the sidebar, ⌘1…6 switch screens (Ctrl on Windows / Linux).

import { setSideCollapsed, sideCollapsed } from "./prefs";
import { navigate, paletteOpen, refresh, screen, sourcesOf, visibleScreens } from "./store";

export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "k") {
      e.preventDefault();
      paletteOpen.value = !paletteOpen.value;
    } else if (key === "r") {
      e.preventDefault();
      void refresh(sourcesOf(screen.value));
    } else if (key === "b" && !e.shiftKey && !(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable]")) {
      e.preventDefault();
      setSideCollapsed(!sideCollapsed.value);
    } else if (key === ",") {
      e.preventDefault();
      navigate("settings");
    } else if (/^[1-6]$/.test(key)) {
      // The n-th screen that shows (Settings has ⌘,).
      const target = visibleScreens.value.filter((s) => s !== "settings")[Number(key) - 1];
      e.preventDefault();
      if (target) navigate(target);
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
