// Leaning around cover: the camera, the server's bullets and the body that can
// be hit agree everywhere in the arena, and no wall can be leaned through.
import assert from "node:assert/strict";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import {
  ARENA_SPAWN_POINTS,
  createShotRng,
  PEEK_CLEARANCE,
  STAND_EYE_HEIGHT,
} from "../../packages/game-config/dist/index.js";
import { PhysicsWorld } from "../../apps/client/src/physics/PhysicsWorld.ts";
import { FirstPersonCamera } from "../../apps/client/src/player/FirstPersonCamera.ts";
import { PlayerController } from "../../apps/client/src/player/PlayerController.ts";
import { castFromBot } from "../../apps/client/src/practice/PracticeBot.ts";
import { loadCollisionGeometryFromGlb } from "../../apps/server/dist/physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../../apps/server/dist/physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../../apps/server/dist/physics/ServerMovementController.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { ServerHitDetection } from "../../apps/server/dist/weapons/ServerHitDetection.js";
import { ServerLagCompensator } from "../../apps/server/dist/weapons/ServerLagCompensator.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";

const DT = 1 / 60;
const geometry = await loadCollisionGeometryFromGlb();
const arena = await ServerPhysicsWorld.createArena();
const physics = new ServerPlayerPhysics(arena);
const movement = new ServerMovementController(arena, physics);
const inputs = new PlayerInputBuffer();
const detection = new ServerHitDetection(arena, physics);
const weapons = new ServerWeaponStateManager();
const players = new Map<string, PlayerState>();
const [spawn] = ARENA_SPAWN_POINTS;

function join(id: string, x: number, y: number, z: number, yaw: number): PlayerState {
  const state = new PlayerState();
  state.isAlive = true;
  const body = physics.createPlayer(id, { ...spawn!, x, y, z, yaw });
  movement.addPlayer(id, yaw, 0);
  detection.registerPlayer(id, body.collider.handle);
  players.set(id, state);
  return state;
}

// --- Client and server, walking and leaning all over the arena -------------
const state = join("walker", spawn!.x, spawn!.y, spawn!.z, spawn!.yaw);
const local = await PhysicsWorld.create();
local.world.createCollider(local.rapier.ColliderDesc.trimesh(geometry.vertices, geometry.indices));
local.world.step();
const camera = new FirstPersonCamera(new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 250));
const player = new PlayerController(local, camera);
physics.respawnPlayer("walker", spawn!);
const start = physics.getFeetPosition(physics.getPlayer("walker")!);
player.setAuthoritativeState({
  positionX: start.x, positionY: start.y, positionZ: start.z,
  velocityY: 0, isCrouching: false, isGrounded: false, wasJumpPressed: false,
});

const rng = createShotRng(7);
let yaw = spawn!.yaw;
let move = { forward: 0, right: 0, crouch: false, peek: 0 };
let worst = 0;
let compared = 0;
let stopped = 0;
let nearest = Infinity;
for (let step = 0; step < 9000; step++) {
  if (step % 40 === 0) {
    move = {
      forward: rng() < 0.7 ? 1 : -1,
      right: Math.floor(rng() * 3) - 1,
      crouch: rng() < 0.25,
      peek: Math.floor(rng() * 3) - 1,
    };
  }
  if (step % 40 < 12) yaw = Math.atan2(Math.sin(yaw + rng() * 0.12), Math.cos(yaw + rng() * 0.12));
  camera.setOrientation(yaw, 0);
  player.fixedUpdate(DT, {
    forward: move.forward, strafe: move.right, sprint: false,
    crouch: move.crouch, jump: false, peek: move.peek,
  });
  local.world.step();
  player.syncCamera();
  inputs.handleInput("walker", {
    sequence: step, forward: move.forward, right: move.right, yaw, pitch: 0,
    isSprinting: false, isCrouching: move.crouch, jump: false, peek: move.peek,
  }, step * 17);
  movement.stepSingleTick(players as never, inputs);

  // The camera eases in and out of a crouch; the server does not.
  if (step % 40 < 32 || move.peek === 0) continue;
  // A fresh gun for every shot: ammo and fire rate have their own tests.
  weapons.removePlayer("walker");
  weapons.addPlayer("walker");
  const fired = weapons.handleFireRequest(
    "walker",
    { shotSequence: 0, yaw, pitch: 0, isNewTriggerPress: true },
    state
  );
  assert.ok(fired.accepted, JSON.stringify(fired));
  const { originX, originY, originZ } = fired.shotEvent;
  const eye = camera.camera.position;
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.camera.quaternion);
  assert.ok(Math.abs(right.y) < 1e-6, "The horizon stays level");
  compared++;
  worst = Math.max(worst, eye.distanceTo(new THREE.Vector3(originX, originY, originZ)));
  if (Math.abs(state.peek) < 0.99) stopped++;
  const gap = local.world.projectPoint(eye, true, undefined, undefined, player.getCollider());
  nearest = Math.min(nearest, eye.distanceTo(gap!.point as THREE.Vector3));
}
console.log(
  `Camera and bullets: ${compared} shots while leaning, at most ${(worst * 100).toFixed(1)} cm apart; ` +
    `${stopped} leans stopped by walls, eyes never nearer than ${(nearest * 100).toFixed(0)} cm`
);
assert.ok(compared > 800, `${compared}`);
assert.ok(stopped > 20, "Walls came into it");
assert.ok(worst < 0.04, `Bullets start where the camera is, not ${worst} m away`);
assert.ok(nearest > PEEK_CLEARANCE * 0.6, `The camera stays out of walls: ${nearest}`);

// --- Being shot around a corner --------------------------------------------
// A wall of our own, high above the arena: its right edge is at x = 0.
const { rapier, world } = arena;
world.createCollider(rapier.ColliderDesc.cuboid(5, 5, 0.25).setTranslation(-5, 55, 0));
world.createCollider(rapier.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, 49.5, 0));
world.step();
// Behind the wall, facing it, just covered; the shooter stands in the open.
join("hider", -0.45, 50, 0.8, 0);
let sequence = 0;
const hold = (peek: number, ticks = 30, extra = {}) => {
  for (let i = 0; i < ticks; i++) {
    inputs.handleInput("hider", {
      sequence: sequence++, forward: 0, right: 0, yaw: 0, pitch: 0,
      isSprinting: false, isCrouching: false, jump: false, peek, ...extra,
    }, 1e6 + sequence * 17);
    movement.stepSingleTick(players as never, inputs);
  }
};
const shootAt = (x: number, y: number) =>
  detection.resolveShot(
    {
      shooterSessionId: "nobody", weaponId: "rail_sniper", shotSequence: 0,
      originX: x, originY: 50 + y, originZ: -10,
      dirX: 0, dirY: 0, dirZ: 1, spreadRadians: 0,
    },
    players as never
  )[0]!;
hold(0);
for (let y = 0.1; y < 1.9; y += 0.1) {
  assert.equal(shootAt(-0.45, y).hitType, "environment", "Covered while upright");
  assert.equal(shootAt(0.05, y).hitType, "miss");
}
hold(1);
const hider = players.get("hider")!;
assert.equal(hider.peek, 1);
assert.equal(shootAt(0.1, 1.5).isHeadshot, true, "The head sticks out");
assert.equal(shootAt(0.1, 0.4).hitType === "player", false, "The legs stay behind the wall");
const chest = shootAt(0.05, 1.05);
assert.deepEqual([chest.hitType, chest.isHeadshot], ["player", false]);

// Someone who saw them lean still hits after they are back in cover
const lag = new ServerLagCompensator();
for (let tick = 0; tick < 10; tick++) lag.record(tick, physics);
hold(0);
for (let tick = 10; tick < 20; tick++) lag.record(tick, physics);
const past = lag.rewindWhile(5, 20, "nobody", physics, () => shootAt(0.1, 1.5));
assert.equal(past.isHeadshot, true, "Judged by what the shooter saw");
assert.notEqual(shootAt(0.1, 1.5).hitType, "player", "And put back afterwards");

// Leaning into the wall next to them gets nowhere, running cancels it
physics.respawnPlayer("hider", { ...spawn!, x: 0.4, y: 50, z: 0 });
hold(-1);
assert.ok(hider.peek > -0.45, `Stopped at the wall: ${hider.peek}`);
physics.respawnPlayer("hider", { ...spawn!, x: 8, y: 50, z: 5 });
hold(1, 30, { isSprinting: true, forward: 1 });
assert.equal(hider.peek, 0, "No leaning while running");
hold(1, 2, { peek: undefined });
assert.equal(hider.peek, 0, "Older pages do not lean");
for (const peek of [2, 0.5, "1"]) {
  assert.equal(
    inputs.handleInput("hider", {
      sequence: sequence + 1000, forward: 0, right: 0, yaw: 0, pitch: 0,
      isSprinting: false, isCrouching: false, jump: false, peek,
    } as never, 9e9).accepted,
    false,
    `Refuses ${peek}`
  );
}
console.log("Shooting leaning players PASSED");

// --- Practice bots see and hit a leaning player ----------------------------
const range = await PhysicsWorld.create();
range.world.createCollider(range.rapier.ColliderDesc.cuboid(5, 5, 0.25).setTranslation(-5, 0, 0));
range.world.createCollider(range.rapier.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0));
range.world.step();
const view = new FirstPersonCamera(new THREE.PerspectiveCamera());
const hidden = new PlayerController(range, view);
hidden.spawnAt(new THREE.Vector3(-0.45, 0, 0.8), new THREE.Quaternion());
const own = range.world.createCollider(range.rapier.ColliderDesc.ball(0.1).setTranslation(0, 30, 0));
const look = () => {
  const feet = hidden.getFeetPosition();
  return castFromBot(range, { x: 0.1, y: 1.5, z: -10 }, { x: 0, y: 0, z: 1 }, 40, own, {
    feet, top: hidden.getTop(), isCrouching: false,
    colliderHandle: hidden.getCollider().handle, leaning: hidden.getLeaningBody(),
  });
};
const stand = (peek: number) => {
  for (let i = 0; i < 40; i++) {
    hidden.fixedUpdate(DT, { forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, peek });
    range.world.step();
    hidden.syncCamera();
  }
};
stand(0);
assert.equal(look(), null, "Bots cannot see through the wall");
assert.ok(Math.abs(view.camera.position.y - hidden.getFeetPosition().y - STAND_EYE_HEIGHT) < 0.01);
stand(1);
assert.equal(look()?.colliderHandle, hidden.getCollider().handle, "But they see who leans out");
stand(0);
assert.equal(look(), null);
console.log("Practice bots PASSED");
console.log("ALL M8.8 PEEK TESTS PASSED");
process.exit(0);
