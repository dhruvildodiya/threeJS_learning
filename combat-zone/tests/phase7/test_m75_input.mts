import assert from "node:assert/strict";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { FirstPersonCamera } from "../../apps/client/src/player/FirstPersonCamera.ts";
import { gyroTurnRate } from "../../apps/client/src/player/gyroSensor.ts";
import { InputManager } from "../../apps/client/src/player/InputManager.ts";
import {
  DEFAULT_BINDINGS,
  keyLabel,
  parseBindings,
  rebind,
} from "../../apps/client/src/player/keyBindings.ts";
import { loadSettings, parseSettings } from "../../apps/client/src/settings.ts";

const listeners = new Map<string, (event: unknown) => void>();
let isPhone = false;
const target = {
  matchMedia: () => ({ matches: isPhone }),
  addEventListener: (type: string, fn: (event: unknown) => void) =>
    listeners.set(type, fn),
  removeEventListener: (type: string) => listeners.delete(type),
};
const canvas = { ...target };
const page = {
  ...target,
  pointerLockElement: canvas as unknown,
  exitPointerLock: () => {
    page.pointerLockElement = null;
    listeners.get("pointerlockchange")!({});
  },
};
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

// Aiming: held by default, or opened and closed by taps
const isAimingNow = () => input.consumeWeaponInput().aimHeld;
const click = () => {
  mouse("mousedown", 2);
  mouse("mouseup", 2);
};
mouse("mousedown", 2);
assert.equal(isAimingNow(), true);
mouse("mouseup", 2);
assert.equal(isAimingNow(), false, "Holding is still the default");
input.setTapToAim(true);
mouse("mousedown", 2);
assert.equal(isAimingNow(), true, "Opens on the press");
mouse("mouseup", 2);
assert.equal(isAimingNow(), true, "A tap keeps the scope open");
click();
assert.equal(isAimingNow(), false, "A second tap closes it");
click();
tap("ShiftLeft");
assert.equal(isAimingNow(), false, "Sprinting closes it");
click();
input.releaseAim();
assert.equal(isAimingNow(), false, "Dying closes it");
click();
page.exitPointerLock();
click();
page.pointerLockElement = canvas;
listeners.get("pointerlockchange")!({});
assert.equal(isAimingNow(), false, "Pausing closes it, clicks in menus do not count");
input.setBindings({ ...DEFAULT_BINDINGS, aim: "KeyQ" });
tap("KeyQ");
assert.equal(isAimingNow(), true, "Works on another key");
input.setTapToAim(false);
assert.equal(isAimingNow(), false, "Back to holding");
input.setBindings(DEFAULT_BINDINGS);
console.log("ALL AIM TESTS PASSED");

// Leaning: held, one side at a time, and never while running
down("KeyQ");
assert.equal(state().peek, -1);
down("KeyE");
assert.equal(state().peek, 0, "Both keys cancel out");
up("KeyQ");
assert.equal(state().peek, 1);
down("KeyW");
down("ShiftLeft");
assert.equal(state().sprint, false, "Leaning walks");
up("KeyE");
assert.deepEqual([state().peek, state().sprint], [0, true], "And runs on afterwards");
up("ShiftLeft");
up("KeyW");
// Keys saved before leaning existed survive, with leaning added
const { peekLeft: _left, peekRight: _right, ...older } = DEFAULT_BINDINGS;
assert.deepEqual(parseBindings({ ...older, lastWeapon: "KeyQ" }), DEFAULT_BINDINGS);
const own = parseBindings({ ...older, lastWeapon: "KeyQ", crouch: "KeyE", reload: "KeyX" });
assert.deepEqual(
  [own.crouch, own.reload, own.peekLeft],
  ["KeyE", "KeyX", "KeyQ"],
  "What the player chose stays"
);
assert.equal(new Set(Object.values(own)).size, Object.keys(DEFAULT_BINDINGS).length);
assert.notDeepEqual(own, DEFAULT_BINDINGS);
console.log("ALL PEEK KEY TESTS PASSED");

// --- Touch controls --------------------------------------------------------
let isPlaying = true;
const phone = new InputManager(canvas as never, (locked: boolean) => {
  isPlaying = locked;
});
phone.setTouchMode(true);
assert.equal(isPlaying, false);
phone.touch.look(10, 0);
assert.equal(phone.consumeMouseDelta().x, 0, "Nothing moves while paused");
phone.requestPointerLock();
assert.equal(isPlaying, true, "Phones take control without a pointer lock");

phone.touch.move(-0.6, 0.8, true);
const run = phone.getMovementInput();
assert.deepEqual([run.strafe, run.forward, run.sprint], [-0.6, 0.8, true]);
phone.touch.look(10, -5);
const turned = phone.consumeMouseDelta();
assert.ok(turned.x > 10 && turned.y < -5);
phone.touch.press("aim");
phone.touch.press("fire");
phone.touch.release("fire");
let trigger = phone.consumeWeaponInput();
assert.deepEqual(
  [trigger.fireJustPressed, trigger.fireHeld, trigger.aimHeld],
  [true, false, true],
  "A quick tap still fires once"
);
phone.touch.press("fire");
phone.touch.press("reload");
phone.consumeWeaponInput();
trigger = phone.consumeWeaponInput();
assert.deepEqual([trigger.fireHeld, trigger.reloadRequested], [true, false]);
phone.touch.press("jump");
phone.touch.release("jump");
assert.equal(phone.getMovementInput().jump, true);
phone.consumeJump();
assert.equal(phone.getMovementInput().jump, false);
phone.touch.selectWeapon(4);
assert.equal(phone.consumeWeaponSlotRequest(), 4);

phone.exitPointerLock();
assert.equal(isPlaying, false);
phone.requestPointerLock();
assert.deepEqual(
  [phone.getMovementInput().forward, phone.consumeWeaponInput().fireHeld],
  [0, false],
  "Pausing lets go of everything"
);
Object.assign(page, { hidden: true });
listeners.get("visibilitychange")!({});
assert.equal(isPlaying, false, "Leaving the app pauses");
phone.dispose();
console.log("ALL TOUCH TESTS PASSED");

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

// --- Gyro aiming -----------------------------------------------------------
// Turns a phone about its own axes and compares where its back points.
for (const angle of [0, 90, 180, 270]) {
  const hold = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    (-angle * Math.PI) / 180
  );
  for (const [alpha, beta] of [[60, 0], [0, 60], [-60, 0], [0, -60]]) {
    const seconds = 1 / 60;
    // The phone's attitude that shows an upright picture, then the small turn.
    const phone = hold.clone().invert().multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(alpha, beta, 0).normalize(),
        (Math.hypot(alpha, beta) * seconds * Math.PI) / 180
      )
    );
    const seen = new THREE.Euler().setFromQuaternion(phone.multiply(hold), "YXZ");
    const rate = gyroTurnRate(alpha, beta, angle);
    assert.ok(Math.abs(rate.yaw * seconds - seen.y) < 1e-6, `Yaw held at ${angle}`);
    assert.ok(Math.abs(rate.pitch * seconds - seen.x) < 1e-6, `Pitch held at ${angle}`);
  }
}
const shake = gyroTurnRate(0, 0.2, 0).yaw;
assert.ok(shake > 0 && shake < (0.2 * Math.PI) / 180 / 5, "Hand shake fades out");

view.setAimSensitivity(1);
view.setOrientation(0, 0);
view.applyGyroTurn(0.1, 0.05);
const scopedTurn = view.getOrientation();
assert.ok(Math.abs(scopedTurn.yaw - 0.05) < 1e-9, "Half the turn at half the zoom");
assert.ok(scopedTurn.yaw > 0 && scopedTurn.pitch > 0, "Left and up");
console.log("ALL GYRO TESTS PASSED");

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
assert.equal(old.tapToAim, false);
assert.equal(parseSettings({ tapToAim: true }).tapToAim, true);
assert.deepEqual(old.gyro, { mode: "off", sensitivity: 1.5, isInverted: false });
assert.deepEqual(
  parseSettings({ gyro: { mode: "scoped", sensitivity: 99, isInverted: true } }).gyro,
  { mode: "scoped", sensitivity: 4, isInverted: true }
);
assert.equal(parseSettings({ gyro: { mode: "toString" } }).gyro.mode, "off");
assert.deepEqual(old.touchLayout, {
  hasLeftFire: false,
  holdToAim: false,
  dragSpeeds: { fire: 1, aim: 1 },
  places: {},
  opacities: {},
});
const moved = parseSettings({
  touchLayout: {
    hasLeftFire: true,
    holdToAim: true,
    dragSpeeds: { fire: 0, aim: 50 },
    places: {
      fire: { x: 0.8, y: 0.7, scale: 1.2 },
      jump: { x: 7, y: -1, scale: 90 },
      map: { x: 0.9, y: 0.2, scale: 1.4 },
      aim: { x: "left", y: 0.5, scale: 1 },
      grenade: { x: 0.5, y: 0.5, scale: 1 },
      guns: { x: 0.3, y: 0.9, scale: 0.8 },
    },
    opacities: { fire: 0, guns: 0.5, jump: 1, aim: "faint", grenade: 0.5 },
  },
}).touchLayout;
assert.deepEqual(moved, {
  hasLeftFire: true,
  holdToAim: true,
  dragSpeeds: { fire: 0, aim: 2 },
  places: {
    fire: { x: 0.8, y: 0.7, scale: 1.2 },
    jump: { x: 1, y: 0, scale: 1.6 },
    map: { x: 0.9, y: 0.2, scale: 1.4 },
    guns: { x: 0.3, y: 0.9, scale: 0.8 },
  },
  opacities: { fire: 0.2, guns: 0.5 },
});
// Older layouts had one visibility for everything but the guns.
const faded = parseSettings({ touchLayout: { opacity: 0.4 } }).touchLayout;
assert.equal(faded.opacities.fire, 0.4);
assert.equal(faded.opacities.map, 0.4);
assert.equal(faded.opacities.guns, undefined);
assert.deepEqual(
  parseSettings({ touchLayout: { ...faded, opacities: { jump: 0.6 } } })
    .touchLayout.opacities,
  { jump: 0.6 },
  "Each part then has its own"
);
for (const broken of [null, "x", { places: 3 }, { places: { fire: null } }, { dragSpeeds: { fire: "fast" } }]) {
  assert.deepEqual(
    parseSettings({ touchLayout: broken }).touchLayout,
    old.touchLayout
  );
}

let saved: string | null = null;
Object.assign(globalThis, { localStorage: { getItem: () => saved } });
assert.equal(loadSettings().graphics, "high");
isPhone = true;
assert.equal(loadSettings().graphics, "low", "Phones start on Low");
saved = '{"graphics":"high"}';
assert.equal(loadSettings().graphics, "high", "But a choice is kept");
console.log("ALL SETTINGS TESTS PASSED");
