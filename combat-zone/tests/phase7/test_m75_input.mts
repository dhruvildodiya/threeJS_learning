import assert from "node:assert/strict";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { FirstPersonCamera } from "../../apps/client/src/player/FirstPersonCamera.ts";
import { InputManager } from "../../apps/client/src/player/InputManager.ts";
import {
  DEFAULT_BINDINGS,
  keyLabel,
  parseBindings,
  rebind,
} from "../../apps/client/src/player/keyBindings.ts";
import { parseSettings } from "../../apps/client/src/settings.ts";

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

// --- Rebinding -------------------------------------------------------------
const swapped = rebind(DEFAULT_BINDINGS, "crouch", "KeyR");
assert.equal(swapped.swappedWith, "reload");
assert.equal(swapped.bindings.reload, "KeyC", "The other action gets the old key");
assert.deepEqual(parseBindings(swapped.bindings), swapped.bindings);
for (const broken of [
  null,
  { crouch: "KeyX" },
  { ...DEFAULT_BINDINGS, crouch: "KeyR" },
  { ...DEFAULT_BINDINGS, crouch: "ControlLeft" },
]) {
  assert.deepEqual(parseBindings(broken), DEFAULT_BINDINGS);
}
assert.equal(keyLabel("Mouse3"), "Mouse 4");
assert.equal(keyLabel("ShiftLeft"), "Shift");

const mouse = (type: "mousedown" | "mouseup", button: number) =>
  listeners.get(type)!({ button, timeStamp: now, preventDefault() {} });
input.consumeWeaponInput();
input.consumeWeaponSlotRequest();
input.setBindings({
  ...swapped.bindings,
  forward: "ArrowUp",
  jump: "Mouse3",
  fire: "KeyF",
  weapon2: "KeyE",
});
down("KeyW");
assert.equal(state().forward, 0, "The old key does nothing");
down("ArrowUp");
down("KeyR");
mouse("mousedown", 3);
assert.deepEqual([state().forward, state().crouch, state().jump], [1, true, true]);
mouse("mouseup", 3);
input.consumeJump();
assert.equal(state().jump, false);
down("KeyF");
assert.equal(input.consumeWeaponInput().fireHeld, true, "Fire on a key");
up("KeyF");
assert.equal(input.consumeWeaponInput().fireHeld, false);
tap("KeyE");
assert.equal(input.consumeWeaponSlotRequest(), 2);
up("KeyR");
up("ArrowUp");
input.setBindings(DEFAULT_BINDINGS);
mouse("mousedown", 0);
assert.equal(input.consumeWeaponInput().fireJustPressed, true);
mouse("mouseup", 0);

// --- Field of view ---------------------------------------------------------
const camera = new THREE.PerspectiveCamera(60);
const view = new FirstPersonCamera(camera);
const turn = () => {
  view.setOrientation(0, 0);
  view.applyMouseDelta(100, 0);
  return -view.getOrientation().yaw;
};
const hipTurn = turn();
view.setFieldOfView(120);
view.resetZoom();
assert.ok(Math.abs(camera.fov - 88.5) < 0.1, "120 across is 88.5 upwards");
assert.equal(turn(), hipTurn, "A wider view keeps the mouse feel");
const gunSize = 1 / (view.getViewModelScale() * Math.tan((camera.fov * Math.PI) / 360));
assert.ok(Math.abs(gunSize - 1 / Math.tan(Math.PI / 6)) < 1e-9, "Same gun size");
view.setAimSensitivity(0.5);
for (let i = 0; i < 200; i++) {
  view.updateZoom(30, 0, 1 / 60);
}
assert.equal(camera.fov, 30, "Sights zoom the same for everyone");
assert.equal(view.getViewModelScale(), 1);
assert.ok(Math.abs(turn() - hipTurn / 4) < 1e-9, "Half zoom, half sensitivity");

// --- Saved settings --------------------------------------------------------
const old = parseSettings({ name: "Ace", sensitivity: 0.003, graphics: "low" });
assert.equal(old.sensitivity, 0.003, "Settings from before this update survive");
assert.equal(old.fieldOfView, 92);
assert.deepEqual(old.crosshair, { shape: "cross", color: "white", size: 8 });
assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(old))), old);
const odd = parseSettings({
  fieldOfView: 500,
  crosshair: { color: "toString", size: "big", shape: 3 },
});
assert.equal(odd.fieldOfView, 120);
assert.equal(odd.crosshair.color, "white");
console.log("ALL SETTINGS TESTS PASSED");
