import assert from "node:assert/strict";
import { WEAPON_LIST, WEAPONS } from "../../packages/game-config/dist/index.js";
import type { ShotHitResult } from "../../packages/shared/dist/index.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, health = 100): PlayerState {
  const ps = new PlayerState();
  ps.sessionId = id;
  ps.health = health;
  ps.maxHealth = 100;
  ps.isAlive = health > 0;
  return ps;
}

const dmg = new ServerDamageManager();

// 1. All 6 weapons apply exact configured damage from @combat-zone/game-config
{
  let seq = 0;
  for (const def of WEAPON_LIST) {
    const players = new Map<string, PlayerState>();
    players.set("a", makePlayer("a"));
    players.set("b", makePlayer("b"));
    const hits: ShotHitResult[] = [
      {
        shooterSessionId: "a",
        shotSequence: seq++,
        weaponId: def.id,
        pelletIndex: 0,
        hitType: "player",
        targetSessionId: "b",
        positionX: 0,
        positionY: 1,
        positionZ: -5,
        normalX: 0,
        normalY: 0,
        normalZ: 1,
        distance: 5,
      },
    ];
    const res = dmg.processShotHits(hits, players);
    assert.equal(res.damagedEvents.length, 1);
    assert.equal(res.damagedEvents[0].appliedDamage, def.damage);
    assert.equal(players.get("b")!.health, 100 - def.damage);
    assert.equal(players.get("b")!.isAlive, true);
    assert.equal(res.eliminatedEvents.length, 0);
  }
  console.log("1. Exact damage for all 6 weapons PASSED");
}

// 2. Environment hits and misses cause zero damage
{
  const dmg2 = new ServerDamageManager();
  const players = new Map([["a", makePlayer("a")], ["b", makePlayer("b")]]);
  const res = dmg2.processShotHits(
    [
      {
        shooterSessionId: "a",
        shotSequence: 0,
        weaponId: "rail_sniper",
        pelletIndex: 0,
        hitType: "environment",
        positionX: 0,
        positionY: 1,
        positionZ: -5,
        normalX: 0,
        normalY: 0,
        normalZ: 1,
        distance: 5,
      },
    ],
    players
  );
  assert.equal(res.damagedEvents.length, 0);
  assert.equal(res.eliminatedEvents.length, 0);
  assert.equal(players.get("b")!.health, 100);
  console.log("2. Environment/miss zero damage PASSED");
}

// 3. Shotgun pellet aggregation & multiple targets in one shot
{
  const dmg3 = new ServerDamageManager();
  const players = new Map([
    ["a", makePlayer("a")],
    ["b", makePlayer("b")],
    ["c", makePlayer("c")],
  ]);
  // 5 pellets hit b (5 * 12 = 60), 2 pellets hit c (2 * 12 = 24), 1 miss
  const hits: ShotHitResult[] = [
    ...Array.from({ length: 5 }, (_, i): ShotHitResult => ({
      shooterSessionId: "a",
      shotSequence: 0,
      weaponId: "plasma_shotgun",
      pelletIndex: i,
      hitType: "player",
      targetSessionId: "b",
      positionX: 0, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    })),
    ...Array.from({ length: 2 }, (_, i): ShotHitResult => ({
      shooterSessionId: "a",
      shotSequence: 0,
      weaponId: "plasma_shotgun",
      pelletIndex: 5 + i,
      hitType: "player",
      targetSessionId: "c",
      positionX: 1, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    })),
    {
      shooterSessionId: "a",
      shotSequence: 0,
      weaponId: "plasma_shotgun",
      pelletIndex: 7,
      hitType: "miss",
      positionX: 2, positionY: 1, positionZ: -35, distance: 35,
    },
  ];
  const res = dmg3.processShotHits(hits, players);
  assert.equal(res.damagedEvents.length, 2);
  assert.equal(players.get("b")!.health, 100 - 5 * WEAPONS.plasma_shotgun.damage);
  assert.equal(players.get("c")!.health, 100 - 2 * WEAPONS.plasma_shotgun.damage);
  // Duplicate shot sequence rejected
  const dup = dmg3.processShotHits(hits, players);
  assert.equal(dup.damagedEvents.length, 0);
  assert.equal(players.get("b")!.health, 40);
  console.log("3. Shotgun aggregation, multi-target & duplicate shot rejection PASSED");
}

// 4. Lethal damage, health clamping, single elimination event & dead-target rejection
{
  const dmg4 = new ServerDamageManager();
  const players = new Map([["a", makePlayer("a")], ["b", makePlayer("b", 50)]]);
  const lethalHit: ShotHitResult[] = [
    {
      shooterSessionId: "a",
      shotSequence: 0,
      weaponId: "rail_sniper",
      pelletIndex: 0,
      hitType: "player",
      targetSessionId: "b",
      positionX: 0, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    },
  ];
  const res1 = dmg4.processShotHits(lethalHit, players);
  assert.equal(players.get("b")!.health, 0, "Health must clamp to 0");
  assert.equal(players.get("b")!.isAlive, false);
  assert.equal(res1.damagedEvents[0].appliedDamage, 50);
  assert.equal(res1.eliminatedEvents.length, 1);
  assert.equal(res1.eliminatedEvents[0].eliminatedSessionId, "b");

  // Further damage against dead player produces zero events
  const res2 = dmg4.processShotHits(
    [{ ...lethalHit[0], shotSequence: 1 }],
    players
  );
  assert.equal(res2.damagedEvents.length, 0);
  assert.equal(res2.eliminatedEvents.length, 0);

  dmg4.removePlayer("b");
  dmg4.clear();
  console.log("4. Lethal damage, clamping, single elimination & dead rejection PASSED");
}

console.log("ALL M5.4 DAMAGE & ELIMINATION TESTS PASSED");
