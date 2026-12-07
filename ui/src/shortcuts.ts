// ⌘K palette, ⌘R refresh the current screen, ⌘, settings, ⌘1…6 switch screens (Ctrl on Windows / Linux).

import { navigate, paletteOpen, refresh, screen, SCREENS, sourcesOf } from "./store";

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
    } else if (key === ",") {
      e.preventDefault();
      navigate("settings");
    } else if (/^[1-6]$/.test(key)) {
      e.preventDefault();
      navigate(SCREENS[Number(key) - 1].id);
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
