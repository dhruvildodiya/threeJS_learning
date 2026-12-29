import assert from "node:assert/strict";
import { InputManager } from "../../apps/client/src/player/InputManager.ts";

const listeners = new Map<string, (event: unknown) => void>();
const target = {
  addEventListener: (type: string, fn: (event: unknown) => void) =>
    listeners.set(type, fn),
  removeEventListener: (type: string) => listeners.delete(type),
};
const canvas = { ...target };
const page = { ...target, pointerLockElement: canvas as unknown };
Object.assign(globalThis, {
  window: target,
  document: page,
  HTMLInputElement: class {},
});

const input = new InputManager(canvas as never);
listeners.get("pointerlockchange")!({});

let now = 0;
const key = (type: "keydown" | "keyup", code: string) =>
  listeners.get(type)!({ code, repeat: false, timeStamp: now, preventDefault() {} });
const down = (code: string) => key("keydown", code);
const up = (code: string) => key("keyup", code);
const tap = (code: string, ms = 80) => {
  down(code);
  now += ms;
  up(code);
};
const state = () => input.getMovementInput();

// Tap Shift, then jump with only W and Space down
down("KeyW");
tap("ShiftLeft");
assert.equal(state().sprint, true, "A tap keeps sprint on");
down("Space");
assert.equal(state().sprint && state().jump, true, "Sprint-jump on two keys");
input.consumeJump();
up("Space");
assert.equal(state().sprint, true, "Still sprinting after the jump");
up("KeyW");
down("KeyW");
assert.equal(state().sprint, false, "Releasing W ends sprint");

// Second tap walks again; holding still works as before
tap("ShiftLeft");
tap("ShiftLeft");
assert.equal(state().sprint, false, "A second tap goes back to walking");
down("ShiftLeft");
now += 600;
assert.equal(state().sprint, true, "Holding sprints");
up("ShiftLeft");
assert.equal(state().sprint, false, "Releasing a hold stops sprint");

// Crouch and losing the pointer both end it
tap("ShiftLeft");
tap("KeyC");
assert.equal(state().sprint, false, "Crouch ends sprint");
tap("ShiftLeft");
page.pointerLockElement = null;
listeners.get("pointerlockchange")!({});
page.pointerLockElement = canvas;
listeners.get("pointerlockchange")!({});
down("KeyW");
assert.equal(state().sprint, false, "Pausing ends sprint");
up("KeyW");
tap("ShiftLeft");
down("KeyW");
assert.equal(state().sprint, false, "A tap while standing does nothing");

// A Space tap between two physics steps still jumps, once
tap("Space", 1);
assert.equal(state().jump, true);
input.consumeJump();
assert.equal(state().jump, false);
console.log("ALL M7.5 INPUT TESTS PASSED");
