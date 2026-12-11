// `app://navigate` from the tray and notifications: which screen, and what to focus on it.

import type { Screen } from "../store";
import { screenAllowed, type Setup } from "./access";

export type FocusKind = "task" | "mr" | "deploy" | "review";

const SCREENS: Screen[] = ["home", "tasks", "mr", "sprint", "deploy", "review", "settings"];
const FOCUS: Partial<Record<Screen, FocusKind>> = { tasks: "task", mr: "mr", deploy: "deploy", review: "review" };

/** The screen to open and the focus request to send, or null for an unknown screen. */
export function resolveNavigate(payload: { screen: string; params?: Record<string, string> }, setup?: Setup): { screen: Screen; focus?: { kind: FocusKind; id: string } } | null {
  const screen = payload.screen as Screen;
  if (!SCREENS.includes(screen)) return null;
  // A screen hidden by the setup (a notification from before a token was removed): open Home.
  if (setup && !screenAllowed(screen, setup)) return { screen: "home" };
  const id = payload.params?.focus;
  const kind = FOCUS[screen];
  return id && kind ? { screen, focus: { kind, id } } : { screen };
}
