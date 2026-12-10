// Interface size: the whole window is zoomed so the layout keeps its proportions on any screen.
// "auto" follows the window size; a number is a fixed size. The default is auto.

import { computed, signal } from "@preact/signals";

export type UiScale = "auto" | 0.85 | 0.9 | 1 | 1.1 | 1.25;
export const UI_SCALES: UiScale[] = ["auto", 0.85, 0.9, 1, 1.1, 1.25];

const KEY = "tg-dock.uiScale";

function load(): UiScale {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  // Nothing chosen yet: auto.
  const n = raw === null || raw === "auto" ? "auto" : Number(raw);
  return UI_SCALES.includes(n as UiScale) ? (n as UiScale) : "auto";
}

export const uiScale = signal<UiScale>(load());
const size = signal(typeof window !== "undefined" ? { w: window.innerWidth, h: window.innerHeight } : { w: 1440, h: 1000 });
if (typeof window !== "undefined") window.addEventListener("resize", () => (size.value = { w: window.innerWidth, h: window.innerHeight }));

/** Auto: 1 at 1440 x 1000 (the size the design was drawn at). Narrower windows shrink with the
 *  width (down to 85%); bigger screens grow until the width or the height runs out (up to 200%),
 *  so a 27" or 4K screen keeps the same proportions as a 24" one instead of wide empty margins. */
export function autoScale(w: number, h = 1000): number {
  const fw = w / 1440;
  const s = fw < 1 ? fw : Math.max(1, Math.min(fw, h / 1000));
  return Math.round(Math.min(2, Math.max(0.85, s)) * 100) / 100;
}

export const effectiveScale = computed(() => (uiScale.value === "auto" ? autoScale(size.value.w, size.value.h) : uiScale.value));

export function setUiScale(v: UiScale): void {
  uiScale.value = v;
  localStorage.setItem(KEY, String(v));
}

/** Room for the one-screen Home (four columns, no scrolling), measured after the zoom. */
export const roomy = computed(() => {
  const k = effectiveScale.value;
  return size.value.w / k >= 1680 && size.value.h / k >= 860;
});
