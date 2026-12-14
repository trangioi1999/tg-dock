// Rules for the Windows notification window (screens/DesktopNotices): which cards show, their
// colour and age, and when they go away.

import type { DesktopNotice } from "../bindings/DesktopNotice";

/** At most this many cards at once; the rest fold into a "+n more" chip. */
export const MAX_CARDS = 3;
/** A card goes away after this long, counted only while the mouse is not over the cards. */
export const SHOW_MS = 8000;

export type Tone = "orange" | "green" | "red" | "amber" | "violet" | "blue";
export type Icon = "lab" | "check" | "chat" | "bot" | "alert" | "rocket" | "play" | "download";

/** Icon and colour of a card by its kind (`NoticeKind::slug`). */
export function look(kind: string): { icon: Icon; tone: Tone } {
  switch (kind) {
    case "review":
    case "assigned":
      return { icon: "lab", tone: "orange" };
    case "approved":
      return { icon: "check", tone: "green" };
    case "comment":
      return { icon: "chat", tone: "blue" };
    case "linearb":
    case "agent-done":
      return { icon: "bot", tone: "violet" };
    case "agent-failed":
    case "pipeline-failed":
      return { icon: "alert", tone: "red" };
    case "pipeline-success":
      return { icon: "rocket", tone: "green" };
    case "pipeline-manual":
      return { icon: "play", tone: "amber" };
    default:
      return { icon: "download", tone: "blue" };
  }
}

export interface Card {
  notice: DesktopNotice;
  /** Time left on screen, in ms. */
  left: number;
}

/** New cards go on top; the newest `MAX_CARDS` show, the rest are counted. */
export function addCards(cards: Card[], fresh: DesktopNotice[]): Card[] {
  const known = new Set(cards.map((c) => c.notice.id));
  const added = fresh.filter((n) => !known.has(n.id)).map((notice) => ({ notice, left: SHOW_MS }));
  return [...added.reverse(), ...cards];
}

export function shownCards(cards: Card[]): { shown: Card[]; more: number } {
  return { shown: cards.slice(0, MAX_CARDS), more: Math.max(0, cards.length - MAX_CARDS) };
}

/** Count down the shown cards (`elapsed` ms) and drop the ones whose time is up. Folded cards wait. */
export function tick(cards: Card[], elapsed: number): Card[] {
  return cards.map((c, i) => (i < MAX_CARDS ? { ...c, left: c.left - elapsed } : c)).filter((c) => c.left > 0);
}

/** "vừa xong", "3 phút", "2 giờ": how long ago the card came. */
export function ageLabel(at: string, now: number = Date.now()): string {
  const then = new Date(at).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor(Math.max(0, now - then) / 60000);
  if (minutes < 1) return "vừa xong";
  if (minutes < 60) return `${minutes} phút`;
  return `${Math.floor(minutes / 60)} giờ`;
}
