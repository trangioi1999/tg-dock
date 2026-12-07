// `app://navigate` from the tray and notifications: which screen, and what to focus on it.

import type { Screen } from "../store";

export type FocusKind = "task" | "mr" | "deploy" | "review";

const SCREENS: Screen[] = ["home", "tasks", "mr", "sprint", "deploy", "review", "settings"];
const FOCUS: Partial<Record<Screen, FocusKind>> = { tasks: "task", mr: "mr", deploy: "deploy", review: "review" };

/** The screen to open and the focus request to send, or null for an unknown screen. */
export function resolveNavigate(payload: { screen: string; params?: Record<string, string> }): { screen: Screen; focus?: { kind: FocusKind; id: string } } | null {
  const screen = payload.screen as Screen;
  if (!SCREENS.includes(screen)) return null;
  const id = payload.params?.focus;
  const kind = FOCUS[screen];
  return id && kind ? { screen, focus: { kind, id } } : { screen };
}
