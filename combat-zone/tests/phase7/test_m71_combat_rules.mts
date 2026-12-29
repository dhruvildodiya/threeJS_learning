import assert from "node:assert/strict";
import {
  ARENA_SPAWN_POINTS,
  WEAPONS,
  computeSpreadRadians,
  createShotRng,
} from "../../packages/game-config/dist/index.js";
import { sanitizePlayerName } from "../../packages/shared/dist/index.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import { ServerHitDetection } from "../../apps/server/dist/weapons/ServerHitDetection.js";
import { ServerLagCompensator } from "../../apps/server/dist/weapons/ServerLagCompensator.js";
import { ServerVitals } from "../../apps/server/dist/weapons/ServerVitals.js";

function makePlayer(id: string): PlayerState {
  const player = new PlayerState();
  player.sessionId = id;
  return player;
}

// 1. Lag compensation: a strafing target is hit where the shooter saw it
{
  const world = await ServerPhysicsWorld.create();
  const physics = new ServerPlayerPhysics(world);
  const hits = new ServerHitDetection(world, physics);
  const lag = new ServerLagCompensator();
  const players = new Map([
    ["shooter", makePlayer("shooter")],
    ["target", makePlayer("target")],
  ]);
  const at = (id: string, x: number, z: number) =>
    physics.createPlayer(id, { id, x, y: 0, z, yaw: 0, pitch: 0 });
  hits.registerPlayer("shooter", at("shooter", 0, 0).collider.handle);
  const target = at("target", 0, -10);
  hits.registerPlayer("target", target.collider.handle);
  world.step();

  const y = target.rigidBody.translation().y;
  for (let tick = 0; tick <= 60; tick++) {
    target.rigidBody.setTranslation({ x: tick * 0.1, y, z: -10 }, true);
    lag.record(tick, physics);
  }

  // Aim at x = 5.0, where the target was at tick 50.
  const len = Math.hypot(5, 10);
  const fire = (viewTick: number | null, originY = 1) =>
    lag.rewindWhile(viewTick, 60, "shooter", physics, () =>
      hits.resolveShot(
        {
          shooterSessionId: "shooter",
          weaponId: "rail_sniper",
          shotSequence: 1,
          originX: 0,
          originY,
          originZ: 0,
          dirX: 5 / len,
          dirY: 0,
          dirZ: -10 / len,
          spreadRadians: 0,
        },
        players
      )
    )[0];

  assert.equal(fire(null).hitType, "miss", "Without rewind the shot misses");
  const body = fire(50);
  assert.equal(body.hitType, "player");
  assert.ok(body.hitType === "player" && !body.isHeadshot);
  const head = fire(50, 1.62);
  assert.ok(head.hitType === "player" && head.isHeadshot);
  assert.ok(Math.abs(target.rigidBody.translation().x - 6) < 1e-4, "Restored");
  // Claims of ancient view times are clamped (tick 0 -> tick 36).
  assert.equal(fire(0).hitType, "miss");
  console.log("1. Lag compensation, restore, clamp & head zone PASSED");

  const damage = new ServerDamageManager();
  const result = damage.processShotHits([head], players);
  assert.equal(result.damagedEvents[0].isHeadshot, true);
  assert.equal(result.eliminatedEvents.length, 1, "Sniper headshot is lethal");
  console.log("2. Headshot damage PASSED");
  physics.dispose();
  world.dispose();
}

// 3. Accuracy: aiming and standing still are rewarded
{
  const still = {
    isGrounded: true,
    isMoving: false,
    isSprinting: false,
    isCrouching: false,
  };
  const rifle = WEAPONS.pulse_rifle;
  const hip = computeSpreadRadians(rifle, { ...still, isAiming: false });
  const ads = computeSpreadRadians(rifle, { ...still, isAiming: true });
  const moving = computeSpreadRadians(rifle, {
    ...still,
    isMoving: true,
    isAiming: false,
  });
  assert.equal(hip, rifle.spreadRadians);
  assert.ok(ads < hip && hip < moving);

  const a = createShotRng(7);
  const b = createShotRng(7);
  const c = createShotRng(8);
  const values = Array.from({ length: 16 }, () => a());
  assert.deepEqual(values, Array.from({ length: 16 }, () => b()));
  assert.notDeepEqual(values, Array.from({ length: 16 }, () => c()));
  assert.ok(values.every((v) => v >= 0 && v < 1));
  console.log("3. Spread & shared shot randomness PASSED");
}

// 4. Regeneration and spawn protection
{
  const vitals = new ServerVitals();
  const player = makePlayer("p");
  player.health = 40;
  const players = new Map([["p", player]]);
  vitals.onDamaged("p");
  for (let i = 0; i < 60 * 4; i++) vitals.update(1 / 60, players);
  assert.equal(player.health, 40, "No regen right after taking damage");
  for (let i = 0; i < 60 * 6; i++) vitals.update(1 / 60, players);
  assert.equal(player.health, 100);

  vitals.protect(player);
  assert.equal(vitals.isProtected("p"), true);
  vitals.endProtection(player);
  assert.equal(player.isSpawnProtected, false);
  vitals.protect(player);
  vitals.update(2.1, players);
  assert.equal(vitals.isProtected("p"), false);
  console.log("4. Regeneration & spawn protection PASSED");
}

for (const { id, x, z, yaw } of ARENA_SPAWN_POINTS) {
  const towardCentre =
    (Math.sin(yaw) * x + Math.cos(yaw) * z) / Math.hypot(x, z);
  assert.ok(towardCentre > 0.99, `${id} must face the arena, not a wall`);
}
console.log("5. Spawn directions PASSED");

assert.equal(sanitizePlayerName("  <b>Neo</b>  "), "bNeob");
assert.equal(sanitizePlayerName("x".repeat(99)).length, 16);
assert.equal(sanitizePlayerName({}), "");
console.log("ALL M7.1 COMBAT RULE TESTS PASSED");
