// App state as signals: the board, the current screen, settings, theme and toasts.

import { computed, signal } from "@preact/signals";
import type { BoardState } from "./bindings/BoardState";
import type { PatchResult } from "./bindings/PatchResult";
import type { SettingsView } from "./bindings/SettingsView";
import type { ReviewRun } from "./bindings/ReviewRun";
import type { SourceChange } from "./bindings/SourceChange";
import type { SourceId } from "./bindings/SourceId";
import type { Theme } from "./bindings/Theme";
import { api, asUiError } from "./api";
import { nextAction } from "./lib/deploy";
import { screenAllowed, sourceAllowed, type Setup } from "./lib/access";

export type Screen = "home" | "tasks" | "mr" | "sprint" | "deploy" | "crs" | "releases" | "review" | "settings" | "onboarding";

export const SCREENS: { id: Exclude<Screen, "settings" | "onboarding">; label: string; sources: SourceId[] }[] = [
  { id: "home", label: "Home", sources: ["jira", "mr", "sprint", "linearb", "deploy"] },
  { id: "tasks", label: "Tasks", sources: ["jira", "gitlab", "sprint"] },
  { id: "mr", label: "Merge requests", sources: ["mr"] },
  { id: "sprint", label: "Sprint", sources: ["sprint"] },
  { id: "deploy", label: "Deploy", sources: ["deploy"] },
  { id: "crs", label: "CRs", sources: ["cr", "mr", "jira"] },
  { id: "releases", label: "Releases", sources: ["cr", "mr", "jira"] },
  { id: "review", label: "Review LinearB", sources: ["linearb"] },
];

const LAST_SCREEN = "tg-dock.lastScreen";

function initialScreen(): Screen {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(LAST_SCREEN) : null;
  return SCREENS.some((s) => s.id === saved) || saved === "settings" ? (saved as Screen) : "home";
}

export const screen = signal<Screen>(initialScreen());
export const board = signal<BoardState | null>(null);
export const settings = signal<SettingsView | null>(null);
export const paletteOpen = signal(false);
/** AI fix runs (Review LinearB), from `runs://update`. */
export const reviewRuns = signal<ReviewRun[]>([]);

export interface Toast {
  id: number;
  kind: "info" | "ok" | "error";
  text: string;
}
export const toasts = signal<Toast[]>([]);
let toastId = 0;

export function toast(text: string, kind: Toast["kind"] = "info", ms = 4000): void {
  const id = ++toastId;
  toasts.value = [...toasts.value, { id, kind, text }];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), ms);
}

export function navigate(next: Screen): void {
  screen.value = next;
  if (next !== "onboarding") localStorage.setItem(LAST_SCREEN, next);
}

/** What is set up (URL and token per tool); decides which screens and sources show. */
export const setup = computed<Setup>(() => settings.value?.setup ?? { jira: false, gitlab: false, github: false });

/** The sources a screen loads, without those of a tool that is not set up. */
export function sourcesOf(s: Screen): SourceId[] {
  return (SCREENS.find((x) => x.id === s)?.sources ?? []).filter((x) => sourceAllowed(x, setup.value));
}

/** Screens in the sidebar order that show with the current setup (settings included). */
/** Until the settings load, every screen shows (as before this rule): the last screen opens at once. */
export const visibleScreens = computed<Exclude<Screen, "onboarding">[]>(() =>
  [...SCREENS.map((x) => x.id), "settings" as const].filter((id) => !settings.value || screenAllowed(id, setup.value)),
);

/** Apply one `board://state` event. */
export function applySourceChange(change: SourceChange): void {
  if (!board.value) return;
  board.value = { ...board.value, [change.source]: change.state } as BoardState;
}

export async function loadBoard(): Promise<void> {
  board.value = await api.boardGet();
}

export async function ensure(sources: SourceId[]): Promise<void> {
  if (sources.length === 0) return;
  board.value = await api.boardEnsure(sources);
}

export async function refresh(sources: SourceId[]): Promise<void> {
  if (sources.length === 0) return;
  board.value = await api.boardRefresh(sources);
}

export async function loadSettings(): Promise<SettingsView> {
  const view = await api.settingsGet();
  settings.value = view;
  return view;
}

/** Save settings; returns the error messages (valid keys are saved anyway). */
export async function patchSettings(patch: Record<string, unknown>): Promise<PatchResult> {
  try {
    const result = await api.settingsPatch(patch);
    await loadSettings();
    return result;
  } catch (e) {
    return { errors: [asUiError(e).message], fieldErrors: {} };
  }
}

// --- theme ---

const systemDark = signal(typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
if (typeof window !== "undefined" && window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", (e) => (systemDark.value = e.matches));
}

export const themeSetting = computed<Theme>(() => settings.value?.config.ui.theme ?? "system");
export const resolvedTheme = computed<"light" | "dark">(() =>
  themeSetting.value === "system" ? (systemDark.value ? "dark" : "light") : themeSetting.value,
);

/** Counts shown on the rail. */
export const railCounts = computed<Partial<Record<Screen, number>>>(() => {
  const b = board.value;
  if (!b) return {};
  return {
    tasks: b.jira.data?.mine.length,
    mr: b.mr.data ? b.mr.data.review.filter((m) => !m.approvedByMe).length : undefined,
    review: b.linearb.data?.items.reduce((n, i) => n + i.threads.length, 0),
    deploy: b.deploy.data?.components.filter((c) => nextAction(c.stages)?.job.action === "play").length,
  };
});
