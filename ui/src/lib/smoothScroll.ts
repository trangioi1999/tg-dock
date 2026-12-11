// Smooth scrolling on top of native scrolling (GSAP ScrollToPlugin).
//
// - Mouse wheels: a notched wheel jumps ~100 px per click. We take over those wheel events and
//   tween the scroll container's scrollTop toward an accumulated target, so it glides with a little
//   inertia. Trackpads, keyboards and scrollbar drags stay native (they are smooth already).
// - scrollToElement: like scrollIntoView({ behavior: "smooth" }), but it lands below the sticky
//   page header instead of under it.
//
// Only scrollTop is animated: content never moves by transform, so `position: sticky` keeps working.
// Both respect prefers-reduced-motion (wheel stays native, scroll-to jumps).

import gsap from "gsap";
import { ScrollToPlugin } from "gsap/ScrollToPlugin";

gsap.registerPlugin(ScrollToPlugin);

/** Wheel glide: short enough to feel direct, long enough to smooth out notches. */
export const WHEEL_DURATION = 0.4;
/** Scroll-to-element: a longer trip, so a little longer. */
export const JUMP_DURATION = 0.45;
export const EASE = "power3.out";
/** Room left between the sticky page header and the element we scrolled to. */
export const HEADER_GAP = 12;
/** Pixels per line for deltaMode = 1 wheels (Firefox sends 3 lines per notch: ~120 px). */
const LINE_PX = 40;

/** Elements whose wheel events stay native (fields, editors, opt-outs). */
const NATIVE = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [data-native-scroll]";

type WheelLike = Pick<WheelEvent, "deltaMode" | "deltaX" | "deltaY"> & { wheelDeltaY?: number };

/**
 * Is this wheel event from a notched mouse wheel (true) or a trackpad / smooth source (false)?
 * - deltaMode line/page: always a wheel (Firefox).
 * - Any horizontal delta: a trackpad (mouse wheels only move one axis).
 * - WebKit/Chromium legacy `wheelDeltaY`: trackpads report exactly -3 × deltaY; wheels report
 *   whole notches of 120.
 * - Otherwise (no wheelDeltaY): large whole-pixel steps look like notches; small or fractional
 *   deltas look like a trackpad.
 */
export function isMouseWheel(e: WheelLike): boolean {
  if (e.deltaMode !== 0) return true;
  if (e.deltaY === 0 || e.deltaX !== 0) return false;
  const legacy = e.wheelDeltaY;
  if (legacy) {
    if (legacy === -3 * e.deltaY) return false;
    return Math.abs(legacy) % 120 === 0;
  }
  return Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50;
}

/**
 * The wheel's vertical delta in the scroller's own pixels. Pixel and line deltas are on-screen
 * pixels, so they are divided by the CSS zoom (the window is zoomed by the interface size), which
 * is what native scrolling does too. `pageHeight` is the scroller's clientHeight.
 */
export function wheelPixels(e: Pick<WheelEvent, "deltaMode" | "deltaY">, pageHeight: number, zoom = 1): number {
  if (e.deltaMode === 2) return e.deltaY * pageHeight * 0.9;
  const px = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY;
  return px / (zoom > 0 ? zoom : 1);
}

/**
 * Where the next wheel step should land. `pending` is the target of the glide in flight (null when
 * none): steps in the same direction add to it, a step the other way starts from where we are now.
 * Clamped to [0, max].
 */
export function nextTarget(current: number, pending: number | null, delta: number, max: number): number {
  const sameWay = pending !== null && Math.sign(pending - current) === Math.sign(delta);
  const base = sameWay ? pending : current;
  return Math.min(Math.max(base + delta, 0), Math.max(max, 0));
}

export interface TargetInput {
  /** Container's current scrollTop. */
  scrollTop: number;
  /** Container's clientHeight and its maximum scrollTop. */
  viewHeight: number;
  max: number;
  /** Element's top relative to the container's padding edge, in CSS pixels (not zoomed). */
  offsetTop: number;
  elHeight: number;
  /** Height covered by the sticky page header (0 when it does not stick). */
  header: number;
  block: "start" | "center";
}

/**
 * The scrollTop that puts the element HEADER_GAP below the sticky header ("start"), or centred in
 * the area below it ("center"). Clamped to [0, max].
 */
export function scrollTargetFor(i: TargetInput): number {
  const room = i.viewHeight - i.header;
  // Centring something taller than the visible area would hide its top: start it instead.
  const y =
    i.block === "center" && i.elHeight < room
      ? i.scrollTop + i.offsetTop - i.header - (room - i.elHeight) / 2
      : i.scrollTop + i.offsetTop - i.header - HEADER_GAP;
  return Math.round(Math.min(Math.max(y, 0), Math.max(i.max, 0)));
}

/** Header height from the `--ph` value Page sets ("96px"), or null when missing. */
export function parsePx(v: string | null | undefined): number | null {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : null;
}

/**
 * The CSS zoom in effect on `el` (the interface size zooms .window): on-screen pixels per CSS pixel.
 * getBoundingClientRect is on-screen, scrollTop is in CSS pixels.
 */
function zoomOf(el: HTMLElement): number {
  const z = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof z === "number" && z > 0) return z;
  return el.offsetHeight ? el.getBoundingClientRect().height / el.offsetHeight : 1;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isScroller(el: Element): boolean {
  const oy = getComputedStyle(el).overflowY;
  return (oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 1;
}

/** The nearest ancestor (or the element) that scrolls vertically. */
export function scrollParent(el: Element | null): HTMLElement | null {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    if (n instanceof HTMLElement && isScroller(n)) return n;
  }
  return null;
}

/**
 * The scroller that should take a wheel step: the nearest ancestor that can still move that way.
 * Stops (null) at a scroller that is at its end and does not chain (overscroll-behavior), as the
 * browser would.
 */
function wheelScroller(from: Element, down: boolean): HTMLElement | null {
  for (let n: Element | null = from; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const cs = getComputedStyle(n);
    const oy = cs.overflowY;
    if (!(oy === "auto" || oy === "scroll" || oy === "overlay")) continue;
    const max = n.scrollHeight - n.clientHeight;
    if (max <= 1) continue;
    // Live position: a glide still heading for the end keeps the wheel here instead of chaining out.
    if (down ? n.scrollTop < max - 1 : n.scrollTop > 0) return n;
    if (cs.overscrollBehaviorY && cs.overscrollBehaviorY !== "auto") return null;
  }
  return null;
}

/** Height of the sticky page header covering the top of `box`, or 0 when it does not stick. */
function stickyHeader(box: HTMLElement): number {
  const head = box.querySelector<HTMLElement>(":scope > .page-h");
  if (!head || getComputedStyle(head).position !== "sticky") return 0;
  return parsePx(box.style.getPropertyValue("--ph")) ?? head.offsetHeight;
}

interface Glide {
  target: number;
  tween: gsap.core.Tween;
}

/** The wheel glide in flight per scroller. */
const glides = new WeakMap<HTMLElement, Glide>();

function onWheel(e: WheelEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  if (!isMouseWheel(e)) return;
  const from = e.target instanceof Element ? e.target : null;
  if (!from || from.closest(NATIVE)) return;
  const box = wheelScroller(from, e.deltaY > 0);
  if (!box) return;
  e.preventDefault();
  const max = box.scrollHeight - box.clientHeight;
  // A glide that finished, or that ScrollToPlugin's autoKill stopped because the user scrolled
  // another way (scrollbar drag, keyboard), is no longer active: start from the live position.
  const prev = glides.get(box);
  const pending = prev?.tween.isActive() ? prev.target : null;
  const target = nextTarget(box.scrollTop, pending, wheelPixels(e, box.clientHeight, zoomOf(box)), max);
  const tween = gsap.to(box, {
    scrollTo: { y: target, autoKill: true },
    duration: WHEEL_DURATION,
    ease: EASE,
    overwrite: true,
  });
  glides.set(box, { target, tween });
}

interface InstallOptions {
  /** Install even where it is skipped by default (jsdom). */
  force?: boolean;
}

/**
 * Smooth mouse-wheel scrolling for every native scroller under `root` (default: the document).
 * Off while prefers-reduced-motion is on (follows changes), and skipped under jsdom unless forced.
 * Returns the uninstall function.
 */
export function installSmoothWheel(root: HTMLElement | Document = document, opts: InstallOptions = {}): () => void {
  if (!opts.force && /jsdom/i.test(navigator.userAgent)) return () => undefined;
  const listen = () => root.addEventListener("wheel", onWheel as EventListener, { passive: false });
  const unlisten = () => root.removeEventListener("wheel", onWheel as EventListener);
  const mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const sync = () => (mq?.matches ? unlisten() : listen());
  sync();
  mq?.addEventListener("change", sync);
  return () => {
    mq?.removeEventListener("change", sync);
    unlisten();
  };
}

/**
 * Scroll `el`'s scroll container so `el` sits just below the sticky page header ("start", default)
 * or centred in the visible area ("center"). Animated, or instant with reduced motion.
 */
export function scrollToElement(el: HTMLElement, opts: { block?: "start" | "center" } = {}): void {
  const box = scrollParent(el.parentElement);
  if (!box) return;
  const boxRect = box.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const zoom = zoomOf(box);
  const y = scrollTargetFor({
    scrollTop: box.scrollTop,
    viewHeight: box.clientHeight,
    max: box.scrollHeight - box.clientHeight,
    offsetTop: (elRect.top - boxRect.top) / zoom - box.clientTop,
    elHeight: elRect.height / zoom,
    header: stickyHeader(box),
    block: opts.block ?? "start",
  });
  glides.delete(box);
  if (prefersReducedMotion()) {
    gsap.killTweensOf(box);
    box.scrollTop = y;
    return;
  }
  gsap.to(box, { scrollTo: { y, autoKill: true }, duration: JUMP_DURATION, ease: EASE, overwrite: true });
}
