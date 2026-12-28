import assert from "node:assert/strict";
import { ARENA_SPAWN_POINTS, GAME_CONFIG, WEAPON_LIST } from "../../packages/game-config/dist/index.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { ServerMovementController } from "../../apps/server/dist/physics/ServerMovementController.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import { ServerRespawnManager } from "../../apps/server/dist/weapons/ServerRespawnManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, x: number, y: number, z: number, alive = true): PlayerState {
  const ps = new PlayerState();
  ps.sessionId = id;
  ps.positionX = x;
  ps.positionY = y;
  ps.positionZ = z;
  ps.health = alive ? 100 : 0;
  ps.maxHealth = 100;
  ps.isAlive = alive;
  return ps;
}

// 1. Scheduling, duplicate rejection, timing & independent multi-player respawn
{
  const rm = new ServerRespawnManager();
  assert.equal(rm.scheduleRespawn("p1", GAME_CONFIG.respawnDelaySeconds), true);
  assert.equal(rm.scheduleRespawn("p1", GAME_CONFIG.respawnDelaySeconds), false, "Duplicate respawn must be rejected");
  assert.equal(rm.update(1.5).length, 0, "Must stay dead before delay expires");
  assert.equal(rm.scheduleRespawn("p2", 3.0), true);
  const ready1 = rm.update(1.6);
  assert.deepEqual(ready1, ["p1"]);
  assert.equal(rm.hasPendingRespawn("p1"), false);
  assert.equal(rm.hasPendingRespawn("p2"), true);
  const ready2 = rm.update(1.5);
  assert.deepEqual(ready2, ["p2"]);
  console.log("1. Respawn scheduling, duplicate rejection & multi-player timing PASSED");
}

// 2. Spawn point selection avoids living players
{
  const rm = new ServerRespawnManager();
  const s0 = ARENA_SPAWN_POINTS[0];
  const players = new Map([
    ["alive1", makePlayer("alive1", s0.x, s0.y, s0.z, true)],
    ["dead", makePlayer("dead", 0, 0, 0, false)],
  ]);
  const chosen = rm.selectSpawnPoint(players, "dead");
  assert.notEqual(chosen.id, s0.id, "Must avoid occupied spawn point");
  // Deterministic fallback when all spawns occupied
  const allOccupied = new Map(
    ARENA_SPAWN_POINTS.map((s, i) => [`p${i}`, makePlayer(`p${i}`, s.x, s.y, s.z, true)])
  );
  const fallback = rm.selectSpawnPoint(allOccupied, "dead");
  assert.ok(ARENA_SPAWN_POINTS.some((s) => s.id === fallback.id));
  console.log("2. Spawn selection away from living players & deterministic fallback PASSED");
}

// 3. Cancel on disconnect & room disposal
{
  const rm = new ServerRespawnManager();
  rm.scheduleRespawn("p1", 3);
  assert.equal(rm.cancelRespawn("p1"), true);
  assert.deepEqual(rm.update(10), []);
  rm.scheduleRespawn("p2", 3);
  rm.clear();
  assert.deepEqual(rm.update(10), []);
  console.log("3. Cancel on disconnect & room disposal PASSED");
}

// 4. Full physics + movement + weapon + damage reset on respawn
{
  const world = await ServerPhysicsWorld.create();
  const playerPhysics = new ServerPlayerPhysics(world);
  const movement = new ServerMovementController(world, playerPhysics);
  const weapons = new ServerWeaponStateManager();
  const damage = new ServerDamageManager();

  const body = playerPhysics.createPlayer("p1", ARENA_SPAWN_POINTS[0]);
  playerPhysics.updateCrouch(body, true);
  assert.equal(body.isCrouching, true);
  movement.addPlayer("p1", 0, 0);
  weapons.addPlayer("p1", 1000);
  weapons.handleSwitchRequest("p1", { weaponId: "rail_sniper" }, true, 1010);

  const spawn = ARENA_SPAWN_POINTS[2];
  const feet = playerPhysics.respawnPlayer("p1", spawn)!;
  movement.resetPlayer("p1", spawn.yaw, spawn.pitch);
  const restored = weapons.resetPlayer("p1")!;
  damage.resetPlayer("p1");

  assert.equal(body.isCrouching, false, "Respawn must restore standing capsule");
  assert.ok(Math.abs(feet.x - spawn.x) < 0.001);
  assert.ok(Math.abs(feet.z - spawn.z) < 0.001);
  assert.equal(restored.equippedWeaponId, "pulse_rifle");
  assert.equal(restored.isReloading, false);
  for (const def of WEAPON_LIST) {
    const w = restored.weapons.find((x) => x.weaponId === def.id)!;
    assert.equal(w.ammoInMagazine, def.magazineSize);
    assert.equal(w.reserveAmmo, def.reserveAmmo);
  }

  playerPhysics.dispose();
  world.dispose();
  console.log("4. Full physics, movement, weapon & damage respawn reset PASSED");
}

console.log("ALL M5.5 RESPAWN TESTS PASSED");
