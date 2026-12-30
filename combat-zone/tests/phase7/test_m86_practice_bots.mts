// Practice bots walk the real arena like players, fight back, and get easier or
// harder with the level. Everything runs without a server or a screen.
import assert from "node:assert/strict";
import { ARENA_SPAWN_POINTS, WEAPONS } from "../../packages/game-config/dist/index.js";
import type { WeaponShotEvent } from "../../packages/shared/dist/index.js";
import { PhysicsWorld } from "../../apps/client/src/physics/PhysicsWorld.js";
import { PlayerController } from "../../apps/client/src/player/PlayerController.js";
import { PlayerLifecycle } from "../../apps/client/src/player/PlayerLifecycle.js";
import { ArenaPaths } from "../../apps/client/src/practice/ArenaPaths.js";
import {
  BotMatch,
  type PlayerHit,
} from "../../apps/client/src/practice/BotMatch.js";
import type { BotLevel } from "../../apps/client/src/practice/botSkill.js";
import { loadCollisionGeometryFromGlb } from "../../apps/server/dist/physics/GlbCollisionLoader.js";

const STEP = 1 / 60;
const { vertices, indices } = await loadCollisionGeometryFromGlb();

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function setUp(level: BotLevel, seed = 7) {
  const world = await PhysicsWorld.create();
  world.world.createCollider(
    world.rapier.ColliderDesc.trimesh(vertices, indices)
  );
  world.world.step();
  const paths = new ArenaPaths(world, ARENA_SPAWN_POINTS);
  const player = new PlayerController(world, {
    getOrientation: () => ({ yaw: 0, pitch: 0 }),
    setOrientation: () => {},
    setOrientationFromQuaternion: () => {},
    updatePosition: () => {},
  });
  const [spawn] = ARENA_SPAWN_POINTS;
  player.setAuthoritativeState({
    positionX: spawn.x,
    positionY: spawn.y,
    positionZ: spawn.z,
    velocityY: 0,
    isCrouching: false,
    isGrounded: true,
    wasJumpPressed: false,
  });
  const shots: WeaponShotEvent[] = [];
  const hits: PlayerHit[] = [];
  const match = new BotMatch(
    world,
    paths,
    level,
    { onShot: (shot) => shots.push(shot), onPlayerHit: (hit) => hits.push(hit) },
    player.getFeetPosition(),
    seeded(seed)
  );
  const step = (isTarget: boolean) => {
    const feet = player.getFeetPosition();
    match.step(
      STEP,
      feet,
      isTarget
        ? {
            feet,
            top: player.getTop(),
            isCrouching: false,
            colliderHandle: player.getCollider().handle,
          }
        : null
    );
    world.world.step();
  };
  return { world, paths, player, match, shots, hits, step };
}

// --- The way around -------------------------------------------------------
{
  const { paths, world } = await setUp("easy");
  const points = paths.getPoints();
  assert.ok(points.length > 2000, `only ${points.length} places to walk`);
  assert.ok(points.some(({ y }) => y > 3), "The upper deck can be reached");
  const random = seeded(1);
  for (let i = 0; i < 300; i++) {
    const from = points[Math.floor(random() * points.length)]!;
    const to = points[Math.floor(random() * points.length)]!;
    const path = paths.findPath(from, to);
    assert.deepEqual(path.at(-1), to, "Every place can be reached from anywhere");
  }
  world.dispose();
  console.log(`[PASS] ${points.length} places, all connected, decks included`);
}

// --- Walking --------------------------------------------------------------
{
  const { match, shots, step, world } = await setUp("normal");
  const visited = new Map<string, Set<string>>();
  let last = match.getSnapshots();
  let stalled = 0;
  for (let i = 0; i < 60 * 60; i++) {
    step(false);
    const bots = match.getSnapshots();
    for (const { sessionId, positionX, positionY, positionZ } of bots) {
      assert.ok(positionY > -0.05, "Bots stay above the floor");
      const cells = visited.get(sessionId) ?? new Set();
      visited.set(
        sessionId,
        cells.add(`${Math.round(positionX / 5)},${Math.round(positionZ / 5)}`)
      );
    }
    if (i % 180 === 0) {
      stalled += bots.filter(
        (bot, n) =>
          i > 0 &&
          Math.hypot(
            bot.positionX - last[n]!.positionX,
            bot.positionZ - last[n]!.positionZ
          ) < 0.3
      ).length;
      last = bots;
    }
  }
  assert.equal(shots.length, 0, "Nobody shoots at a dead or protected player");
  for (const cells of visited.values()) {
    assert.ok(cells.size > 12, `a bot only saw ${cells.size} parts of the arena`);
  }
  assert.ok(stalled <= 4, `bots stood still for 3 seconds ${stalled} times`);
  world.dispose();
  console.log("[PASS] Bots roam the arena, keep moving and leave the dead alone");
}

// --- Shooting back --------------------------------------------------------
{
  const damagePerMinute = async (level: BotLevel) => {
    const runs = await Promise.all(
      [3, 7, 11].map(async (seed) => {
        const { hits, shots, step, world } = await setUp(level, seed);
        for (let i = 0; i < 60 * 45; i++) {
          step(true);
        }
        assert.ok(shots.length > 10, `${level} bots find the player and fire`);
        for (const { hits: pellets, weaponId } of shots) {
          assert.equal(pellets.length, WEAPONS[weaponId].pellets);
        }
        world.dispose();
        return hits.reduce((sum, { damage }) => sum + damage, 0);
      })
    );
    return Math.round(runs.reduce((a, b) => a + b, 0) / (3 * 0.75));
  };
  const easy = await damagePerMinute("easy");
  const normal = await damagePerMinute("normal");
  const hard = await damagePerMinute("hard");
  assert.ok(easy > 0 && normal > easy * 1.2 && hard > normal * 1.2, `${easy} ${normal} ${hard}`);
  console.log(`[PASS] Damage a minute: easy ${easy}, normal ${normal}, hard ${hard}`);
}

// --- Getting shot ---------------------------------------------------------
{
  const { match, player, step, world } = await setUp("easy");
  const feet = player.getFeetPosition();
  const origin = { ...feet, y: feet.y + 1.62 };
  const [bot] = match.getSnapshots();
  const shoot = (y: number, damage: number) =>
    match.receiveShots(
      [
        {
          pelletIndex: 0,
          endPoint: { x: 0, y: 0, z: 0 },
          hit: {
            colliderHandle: colliderOf(match),
            distance: 5,
            point: { x: bot!.positionX, y: bot!.positionY + y, z: bot!.positionZ },
            normal: { x: 0, y: 1, z: 0 },
          },
        } as never,
      ],
      { ...WEAPONS.pulse_rifle, damage },
      origin,
      feet
    );
  const [body] = shoot(1, 20);
  assert.equal(body!.damage, 20);
  assert.equal(body!.isHeadshot, false);
  const [head] = shoot(1.7, 20);
  assert.equal(head!.damage, Math.round(20 * WEAPONS.pulse_rifle.headshotMultiplier));
  assert.ok(head!.isHeadshot);
  const [kill] = shoot(1, 500);
  assert.ok(kill!.isKill);
  assert.deepEqual(shoot(1, 20), [], "The dead cannot be shot");
  assert.equal(match.getSnapshots()[0]!.isAlive, false);
  for (let i = 0; i < 60 * 3.2; i++) {
    step(false);
  }
  const back = match.getSnapshots()[0]!;
  assert.ok(back.isAlive && back.health === 100 && back.deaths === 1);
  world.dispose();
  console.log("[PASS] Bots take damage and headshots, die and come back");
}

/** The first bot's collider; bots are made in order. */
function colliderOf(match: BotMatch): number {
  return (
    match as unknown as { bots: readonly { colliderHandle: number }[] }
  ).bots[0]!.colliderHandle;
}

// --- The player's own health ----------------------------------------------
{
  let respawns = 0;
  const life = new PlayerLifecycle({ onRespawn: () => respawns++ });
  assert.equal(life.applyDamage(60), 60);
  life.update(4.9);
  assert.equal(life.getSnapshot().currentHealth, 40, "Healing waits");
  for (let i = 0; i < 60 * 4; i++) {
    life.update(STEP);
  }
  assert.equal(life.getSnapshot().currentHealth, 100, "Out of a fight you heal");
  life.applyDamage(500);
  assert.equal(life.isAlive(), false);
  life.update(3.1);
  assert.equal(respawns, 1);
  assert.equal(life.applyDamage(50), 0, "Nobody is shot the moment they return");
  life.endProtection();
  assert.equal(life.applyDamage(50), 50, "Shooting ends the protection");
  console.log("[PASS] The player heals, respawns and is protected at first");
}

console.log("Milestone 86 practice bots PASSED.");
