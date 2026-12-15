import { describe, expect, it } from "vitest";
import { pauseLoops } from "./idle";

function anim(iterations: number, playState: AnimationPlayState) {
  const a = {
    playState,
    effect: { getTiming: () => ({ iterations }) },
    pause() {
      a.playState = "paused";
    },
    play() {
      a.playState = "running";
    },
  };
  return a;
}

describe("pauseLoops", () => {
  it("pauses only looping animations and resumes them", () => {
    const loop = anim(Infinity, "running");
    const once = anim(1, "running");
    const doc = { getAnimations: () => [loop, once] as unknown as Animation[] };
    expect(pauseLoops(doc, true)).toBe(1);
    expect([loop.playState, once.playState]).toEqual(["paused", "running"]);
    expect(pauseLoops(doc, false)).toBe(1);
    expect(loop.playState).toBe("running");
  });
});
