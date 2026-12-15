// Looping animations (spinners, "running" dots) keep the window redrawing every frame, which costs
// CPU and GPU even when nobody looks. While the window is hidden or not focused they are paused.

/** Pause (`idle`) or resume the looping animations of `doc`; returns how many changed. */
export function pauseLoops(doc: Pick<Document, "getAnimations">, idle: boolean): number {
  let n = 0;
  // Older WebViews (and the test DOM) have no Web Animations API: nothing to pause.
  if (typeof doc.getAnimations !== "function") return 0;
  for (const a of doc.getAnimations()) {
    if (a.effect?.getTiming().iterations !== Infinity) continue;
    if (idle && a.playState === "running") (a.pause(), n++);
    else if (!idle && a.playState === "paused") (a.play(), n++);
  }
  return n;
}

/** Follow focus and visibility: loops run only while the window is in front. Returns the cleanup. */
export function watchIdle(win: Window = window): () => void {
  const doc = win.document;
  const update = () => {
    const idle = doc.visibilityState === "hidden" || !doc.hasFocus();
    doc.documentElement.classList.toggle("idle", idle);
    pauseLoops(doc, idle);
  };
  // A spinner that starts while idle (a background refresh) is paused too.
  const onStart = (e: Event) => (e as AnimationEvent).animationName && doc.documentElement.classList.contains("idle") && pauseLoops(doc, true);
  win.addEventListener("focus", update);
  win.addEventListener("blur", update);
  doc.addEventListener("visibilitychange", update);
  doc.addEventListener("animationstart", onStart, true);
  update();
  return () => {
    win.removeEventListener("focus", update);
    win.removeEventListener("blur", update);
    doc.removeEventListener("visibilitychange", update);
    doc.removeEventListener("animationstart", onStart, true);
  };
}
