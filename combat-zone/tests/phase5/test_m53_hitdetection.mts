import assert from "node:assert/strict";
import { WEAPONS } from "../../packages/game-config/dist/index.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { ServerHitDetection } from "../../apps/server/dist/weapons/ServerHitDetection.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, x: number, y: number, z: number): PlayerState {
  const ps = new PlayerState();
  ps.sessionId = id;
  ps.positionX = x;
  ps.positionY = y;
  ps.positionZ = z;
  ps.health = 100;
  ps.isAlive = true;
  return ps;
}

const world = await ServerPhysicsWorld.create();
// Static floor at y = 0 + wall at z = -10 spanning x = [-5, 5], y = [0, 4]
const wallCollider = world.world.createCollider(
  world.rapier.ColliderDesc.cuboid(5, 2, 0.2).setTranslation(0, 2, -10)
);
const playerPhysics = new ServerPlayerPhysics(world);
const hitDetection = new ServerHitDetection(world, playerPhysics);
const players = new Map<string, PlayerState>();

const shooter = makePlayer("shooter", 0, 0, 0);
const targetA = makePlayer("targetA", 0, 0, -5);
const targetB = makePlayer("targetB", 0, 0, -7);
const behindWall = makePlayer("behindWall", 0, 0, -14);

for (const p of [shooter, targetA, targetB, behindWall]) {
  players.set(p.sessionId, p);
  const body = playerPhysics.createPlayer(p.sessionId, {
    id: p.sessionId,
    x: p.positionX,
    y: p.positionY,
    z: p.positionZ,
    yaw: 0,
    pitch: 0,
  });
  hitDetection.registerPlayer(p.sessionId, body.collider.handle);
}
world.world.step();

const centerRng = () => 0; // deterministic center ray

// 1. Direct player hit, nearest selection (targetA before targetB), self excluded, health untouched
const hitA = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 0, originX: 0, originY: 1.0, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(hitA.length, 1);
assert.equal(hitA[0].hitType, "player");
assert.equal(hitA[0].targetSessionId, "targetA");
assert.equal(targetA.health, 100, "M5.3 must not reduce player health");
console.log("1. Direct player hit, nearest selection & self-exclusion PASSED");

// 2. Dead player excluded -> ray hits targetB behind dead targetA
targetA.isAlive = false;
const hitB = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 1, originX: 0, originY: 1.0, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(hitB[0].hitType, "player");
assert.equal(hitB[0].targetSessionId, "targetB");
console.log("2. Dead player exclusion PASSED");

// 3. Wall obstruction: with both targetA & targetB dead, wall at z=-10 blocks behindWall at z=-14
targetB.isAlive = false;
const hitWall = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 2, originX: 0, originY: 1.0, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(hitWall[0].hitType, "environment");
assert.ok(hitWall[0].distance < 10.1, `Expected wall hit near 9.8m, got ${hitWall[0].distance}`);
console.log("3. Wall obstruction PASSED");

// 4. Missed shot & max weapon range
const miss = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "plasma_shotgun", shotSequence: 3, originX: 0, originY: 1.6, originZ: 0, dirX: 0, dirY: 1, dirZ: 0 },
  players,
  centerRng
);
assert.equal(miss.length, WEAPONS.plasma_shotgun.pellets);
for (const m of miss) {
  assert.equal(m.hitType, "miss");
  assert.equal(m.distance, WEAPONS.plasma_shotgun.maxRange);
}

// Target beyond plasma_shotgun maxRange (35m) must miss
const farTarget = makePlayer("far", 40, 0, 0);
players.set("far", farTarget);
const farBody = playerPhysics.createPlayer("far", { id: "far", x: 40, y: 0, z: 0, yaw: 0, pitch: 0 });
hitDetection.registerPlayer("far", farBody.collider.handle);
const outOfRange = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "plasma_shotgun", shotSequence: 4, originX: 0, originY: 1.0, originZ: 0, dirX: 1, dirY: 0, dirZ: 0 },
  players,
  centerRng
);
assert.equal(outOfRange[0].hitType, "miss");
console.log("4. Miss, shotgun 8-pellet count & max range PASSED");

// 5. Standing vs crouching hitbox & moving hitbox
targetA.isAlive = true;
const bodyA = playerPhysics.getPlayer("targetA")!;
// Move targetA to (0, 0, -5) and check standing head-level ray (y = 1.62)
const standHit = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 5, originX: 0, originY: 1.62, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(standHit[0].hitType, "player");
assert.equal(standHit[0].targetSessionId, "targetA");

// Crouch targetA -> top drops below 1.62 -> ray passes over head and hits wall!
playerPhysics.updateCrouch(bodyA, true);
const crouchMiss = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 6, originX: 0, originY: 1.62, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(crouchMiss[0].hitType, "environment", "High shot should clear crouched target and hit wall");

// Lower ray hits crouched targetA
const crouchHit = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 7, originX: 0, originY: 0.9, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(crouchHit[0].hitType, "player");
assert.equal(crouchHit[0].targetSessionId, "targetA");

// Moving hitbox: shift targetA sideways -> old line hits wall
bodyA.rigidBody.setTranslation({ x: 3, y: 0.9, z: -5 }, true);
const movedMiss = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 8, originX: 0, originY: 0.9, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(movedMiss[0].hitType, "environment");
console.log("5. Standing/crouching & moving hitboxes PASSED");

// 6. Disconnect cleanup
hitDetection.unregisterPlayer(bodyA.collider.handle);
playerPhysics.removePlayer("targetA");
const afterRemove = hitDetection.resolveShot(
  { shooterSessionId: "shooter", weaponId: "rail_sniper", shotSequence: 9, originX: 3, originY: 0.9, originZ: 0, dirX: 0, dirY: 0, dirZ: -1 },
  players,
  centerRng
);
assert.equal(afterRemove[0].hitType, "environment");

hitDetection.clear();
playerPhysics.dispose();
world.world.removeCollider(wallCollider, false);
world.dispose();
console.log("6. Disconnect & disposal cleanup PASSED");
console.log("ALL M5.3 HIT DETECTION TESTS PASSED");
