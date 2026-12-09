// Look-and-feel choices kept on this machine only (like the interface size): they apply at once
// and are not part of config.json.

import { signal } from "@preact/signals";

const DOCK_KEY = "tg-dock.showDock";

function stored(key: string): string | null {
  return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
}

/** The dock at the bottom of the window. Hidden unless the user turned it on (Settings → System); the sidebar has every screen too. */
export const showDock = signal<boolean>(stored(DOCK_KEY) === "1");

export function setShowDock(on: boolean): void {
  showDock.value = on;
  localStorage.setItem(DOCK_KEY, on ? "1" : "0");
}

const SIDE_KEY = "tg-dock.sideCollapsed";

/** The sidebar shrunk to its icons (labels show as tooltips). */
export const sideCollapsed = signal<boolean>(stored(SIDE_KEY) === "1");

export function setSideCollapsed(on: boolean): void {
  sideCollapsed.value = on;
  localStorage.setItem(SIDE_KEY, on ? "1" : "0");
}
