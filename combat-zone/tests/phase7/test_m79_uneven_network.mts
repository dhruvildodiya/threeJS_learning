import assert from "node:assert/strict";
import {
  InterpolationDelay,
  MAX_INTERPOLATION_DELAY_MS,
  MIN_INTERPOLATION_DELAY_MS,
} from "../../apps/client/src/players/InterpolationDelay.ts";
import { ServerMovementController } from "../../apps/server/src/physics/ServerMovementController.ts";

/** Feeds updates `gapMs` apart while drawing at 60 fps. */
function play(delay: InterpolationDelay, gapMs: number, startMs: number, ms: number) {
  let next = startMs;
  for (let now = startMs; now < startMs + ms; now += 1000 / 60) {
    if (now >= next) {
      delay.push(Math.round(now), now);
      next += gapMs;
    }
    delay.update(1 / 60);
  }
  return startMs + ms;
}

const delay = new InterpolationDelay();
let now = play(delay, 40, 0, 3000);
assert.equal(delay.currentMs, MIN_INTERPOLATION_DELAY_MS, "Smooth stays snappy");
now = play(delay, 105, now, 3000);
assert.ok(delay.currentMs > 130, `Covers slow updates: ${delay.currentMs}`);
assert.ok(delay.currentMs < 180, `Not more than needed: ${delay.currentMs}`);
now = play(delay, 600, now, 3000);
assert.equal(delay.currentMs, MAX_INTERPOLATION_DELAY_MS, "Delay is capped");
now = play(delay, 40, now, 20_000);
assert.equal(delay.currentMs, MIN_INTERPOLATION_DELAY_MS, "Recovers");
delay.push(1e7, now + 60_000);
delay.update(1);
assert.equal(delay.currentMs, MIN_INTERPOLATION_DELAY_MS, "A pause is not lag");
console.log("Interpolation delay follows the connection PASSED");

// A server that only gets to run every 100 ms must still keep real time.
const controller = new ServerMovementController(
  { step() {} } as never,
  {} as never
);
let steps = 0;
for (let i = 0; i < 100; i++) {
  steps += controller.update(0.1, new Map(), {} as never);
}
assert.ok(Math.abs(steps - 600) <= 1, `Lost time: ${steps}/600 steps`);
assert.ok(controller.update(5, new Map(), {} as never) <= 15, "Catch-up is bounded");
console.log("Paused server catches up PASSED");
