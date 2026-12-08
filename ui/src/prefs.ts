// Look-and-feel choices kept on this machine only (like the interface size): they apply at once
// and are not part of config.json.

import { signal } from "@preact/signals";

const DOCK_KEY = "tg-dock.showDock";

function stored(key: string): string | null {
  return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
}

/** The dock at the bottom of the window. Shown unless the user turned it off; the sidebar has every screen too. */
export const showDock = signal<boolean>(stored(DOCK_KEY) !== "0");

export function setShowDock(on: boolean): void {
  showDock.value = on;
  localStorage.setItem(DOCK_KEY, on ? "1" : "0");
}
