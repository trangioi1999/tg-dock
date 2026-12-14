// Events pushed by the Rust side.

import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SourceChange } from "./bindings/SourceChange";
import type { TagWatch } from "./bindings/TagWatch";
import type { ReviewRun } from "./bindings/ReviewRun";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import { isTauri } from "./api";

export interface EventPayloads {
  "board://state": SourceChange;
  "deploy://watch": TagWatch;
  "runs://update": ReviewRun[];
  "app://navigate": { screen: string; params?: Record<string, string> };
  "update://state": UpdateStatus;
  /** Windows notification window: new cards are waiting. */
  "notify://changed": null;
  /** The "+n more" chip in the notification window: open the bell's list. */
  "app://open-notifications": null;
}

type Listener<E extends keyof EventPayloads> = (payload: EventPayloads[E]) => void;

const local = new Map<string, Set<(payload: unknown) => void>>();

/** Subscribe; returns an unsubscribe function. */
export async function on<E extends keyof EventPayloads>(event: E, listener: Listener<E>): Promise<UnlistenFn> {
  if (isTauri()) return listen<EventPayloads[E]>(event, (e) => listener(e.payload));
  const set = local.get(event) ?? new Set();
  set.add(listener as (payload: unknown) => void);
  local.set(event, set);
  return () => set.delete(listener as (payload: unknown) => void);
}

/** Mock mode and tests: deliver an event as if Rust sent it. */
export function emitLocal<E extends keyof EventPayloads>(event: E, payload: EventPayloads[E]): void {
  for (const l of local.get(event) ?? []) l(payload);
}
