// Interface size: the whole window is zoomed so the layout keeps its proportions on any screen.
// "auto" follows the window width; a number is a fixed size the user picked in Settings.

import { computed, signal } from "@preact/signals";

export type UiScale = "auto" | 0.85 | 0.9 | 1 | 1.1 | 1.25;
export const UI_SCALES: UiScale[] = ["auto", 0.85, 0.9, 1, 1.1, 1.25];

const KEY = "tg-dock.uiScale";

function load(): UiScale {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  const n = raw === null || raw === "auto" ? "auto" : Number(raw);
  return UI_SCALES.includes(n as UiScale) ? (n as UiScale) : "auto";
}

export const uiScale = signal<UiScale>(load());
const width = signal(typeof window !== "undefined" ? window.innerWidth : 1440);
if (typeof window !== "undefined") window.addEventListener("resize", () => (width.value = window.innerWidth));

/** Auto: 1 at 1440 px wide (the size the design was drawn at), smaller on small windows, a little larger on big screens. */
export function autoScale(w: number): number {
  return Math.round(Math.min(1.2, Math.max(0.8, w / 1440)) * 100) / 100;
}

export const effectiveScale = computed(() => (uiScale.value === "auto" ? autoScale(width.value) : uiScale.value));

export function setUiScale(v: UiScale): void {
  uiScale.value = v;
  localStorage.setItem(KEY, String(v));
}
