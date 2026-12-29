import assert from "node:assert/strict";
import { WEAPONS } from "../../packages/game-config/dist/index.js";
import type {
  PlayerEliminatedEvent,
  PlayerStateSnapshot,
  ShotHitResult,
} from "../../packages/shared/dist/index.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import {
  POINTS_PER_ELIMINATION,
  ServerScoreManager,
} from "../../apps/server/dist/weapons/ServerScoreManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import {
  KILL_FEED_MAX_ENTRIES,
  KILL_FEED_TTL_MS,
  addKillFeedEntry,
  formatPlayerName,
  formatWeaponName,
  pruneKillFeedEntries,
  sortScoreboardPlayers,
} from "../../apps/client/src/players/scoreboardUtils.ts";

function makeServerPlayer(id: string, health = 100): PlayerState {
  const ps = new PlayerState();
  ps.sessionId = id;
  ps.health = health;
  ps.maxHealth = 100;
  ps.isAlive = health > 0;
  return ps;
}

function makeSnapshot(
  id: string,
  kills: number,
  deaths: number,
  score: number,
  joinedAt = 0
): PlayerStateSnapshot {
  return {
    sessionId: id,
    name: id,
    characterId: "",
    joinedAt,
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    velocityX: 0,
    velocityY: 0,
    velocityZ: 0,
    yaw: 0,
    pitch: 0,
    health: 100,
    maxHealth: 100,
    isMoving: false,
    isSprinting: false,
    isCrouching: false,
    isGrounded: true,
    isAlive: true,
    isSpawnProtected: false,
    isReady: false,
    rematchVote: false,
    lastProcessedInputSequence: -1,
    equippedWeaponId: "pulse_rifle",
    isReloading: false,
    kills,
    deaths,
    score,
  };
}

// 1. Basic elimination scoring & duplicate elimination rejection
{
  const scoreMgr = new ServerScoreManager();
  const players = new Map([
    ["a", makeServerPlayer("a")],
    ["b", makeServerPlayer("b")],
  ]);
  for (const p of players.values()) scoreMgr.initializePlayer(p);
  assert.equal(players.get("a")!.kills, 0);
  assert.equal(players.get("a")!.deaths, 0);
  assert.equal(players.get("a")!.score, 0);

  const event: PlayerEliminatedEvent = {
    attackerSessionId: "a",
    eliminatedSessionId: "b",
    weaponId: "rail_sniper",
    shotSequence: 0,
  };
  assert.equal(scoreMgr.recordElimination(event, players), true);
  assert.equal(players.get("a")!.kills, 1);
  assert.equal(players.get("a")!.score, POINTS_PER_ELIMINATION);
  assert.equal(players.get("a")!.deaths, 0);
  assert.equal(players.get("b")!.kills, 0);
  assert.equal(players.get("b")!.deaths, 1);
  assert.equal(players.get("b")!.score, 0);

  // Duplicate elimination event while victim is dead must be rejected
  assert.equal(scoreMgr.recordElimination(event, players), false);
  assert.equal(players.get("a")!.kills, 1);
  assert.equal(players.get("b")!.deaths, 1);
  console.log("1. Basic elimination scoring & duplicate rejection PASSED");
}

// 2. Respawn preserves statistics and allows subsequent scoring (even if shotSequence resets to 0)
{
  const scoreMgr = new ServerScoreManager();
  const players = new Map([
    ["a", makeServerPlayer("a")],
    ["b", makeServerPlayer("b")],
  ]);
  for (const p of players.values()) scoreMgr.initializePlayer(p);
  const event: PlayerEliminatedEvent = {
    attackerSessionId: "a",
    eliminatedSessionId: "b",
    weaponId: "pulse_rifle",
    shotSequence: 0,
  };
  assert.equal(scoreMgr.recordElimination(event, players), true);
  scoreMgr.markRespawned("b");
  assert.equal(players.get("a")!.score, 1, "Respawn must preserve attacker score");
  assert.equal(players.get("b")!.deaths, 1, "Respawn must preserve victim deaths");

  assert.equal(scoreMgr.recordElimination(event, players), true);
  assert.equal(players.get("a")!.kills, 2);
  assert.equal(players.get("a")!.score, 2);
  assert.equal(players.get("b")!.deaths, 2);
  console.log("2. Respawn stats preservation & next-life scoring PASSED");
}

// 3. Shotgun single target (8 pellets -> 1 kill) & simultaneous double-kill (2 victims -> 2 kills)
{
  const dmgMgr = new ServerDamageManager();
  const scoreMgr = new ServerScoreManager();
  const players = new Map([
    ["a", makeServerPlayer("a")],
    ["b", makeServerPlayer("b", 40)],
    ["c", makeServerPlayer("c", 30)],
  ]);
  for (const p of players.values()) scoreMgr.initializePlayer(p);

  // 8 pellets hit b (8 * 12 = 96 >= 40) -> MUST produce only 1 elimination!
  const singleTargetPellets: ShotHitResult[] = Array.from(
    { length: 8 },
    (_, i): ShotHitResult => ({
      shooterSessionId: "a",
      shotSequence: 1,
      weaponId: "plasma_shotgun",
      pelletIndex: i,
      hitType: "player",
      targetSessionId: "b",
      positionX: 0, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    })
  );
  const res1 = dmgMgr.processShotHits(singleTargetPellets, players);
  assert.equal(res1.eliminatedEvents.length, 1);
  for (const el of res1.eliminatedEvents) {
    assert.equal(scoreMgr.recordElimination(el, players), true);
  }
  assert.equal(players.get("a")!.kills, 1);
  assert.equal(players.get("a")!.score, 1);
  assert.equal(players.get("b")!.deaths, 1);

  // Reset b for simultaneous double-kill test (4 pellets hit b, 4 hit c)
  players.get("b")!.health = 40;
  players.get("b")!.isAlive = true;
  dmgMgr.resetPlayer("b");
  scoreMgr.markRespawned("b");

  const doubleKillPellets: ShotHitResult[] = [
    ...Array.from({ length: 4 }, (_, i): ShotHitResult => ({
      shooterSessionId: "a",
      shotSequence: 2,
      weaponId: "plasma_shotgun",
      pelletIndex: i,
      hitType: "player",
      targetSessionId: "b",
      positionX: 0, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    })),
    ...Array.from({ length: 4 }, (_, i): ShotHitResult => ({
      shooterSessionId: "a",
      shotSequence: 2,
      weaponId: "plasma_shotgun",
      pelletIndex: 4 + i,
      hitType: "player",
      targetSessionId: "c",
      positionX: 1, positionY: 1, positionZ: -5,
      normalX: 0, normalY: 0, normalZ: 1, distance: 5,
    })),
  ];
  const res2 = dmgMgr.processShotHits(doubleKillPellets, players);
  assert.equal(res2.eliminatedEvents.length, 2);
  for (const el of res2.eliminatedEvents) {
    assert.equal(scoreMgr.recordElimination(el, players), true);
  }
  assert.equal(players.get("a")!.kills, 3);
  assert.equal(players.get("a")!.score, 3);
  assert.equal(players.get("b")!.deaths, 2);
  assert.equal(players.get("c")!.deaths, 1);

  // Self-elimination only increments death, never kill/score
  players.get("c")!.isAlive = true;
  players.get("c")!.health = 10;
  scoreMgr.markRespawned("c");
  assert.equal(
    scoreMgr.recordElimination(
      { attackerSessionId: "c", eliminatedSessionId: "c", weaponId: "pulse_rifle", shotSequence: 0 },
      players
    ),
    true
  );
  assert.equal(players.get("c")!.deaths, 2);
  assert.equal(players.get("c")!.kills, 0);
  assert.equal(players.get("c")!.score, 0);

  scoreMgr.removePlayer("b");
  scoreMgr.clear();
  console.log("3. Shotgun single/double kill, self-elim & cleanup PASSED");
}

// 4. Scoreboard sorting (score desc -> kills desc -> deaths asc) & kill feed utils
{
  const sorted = sortScoreboardPlayers([
    makeSnapshot("low_score", 2, 1, 1, 1),
    makeSnapshot("tie_more_deaths", 3, 4, 3, 2),
    makeSnapshot("tie_fewer_deaths", 3, 1, 3, 3),
    makeSnapshot("tie_fewer_kills", 2, 0, 3, 4),
    makeSnapshot("top_score", 5, 2, 5, 5),
  ]);
  assert.deepEqual(
    sorted.map((p) => p.sessionId),
    ["top_score", "tie_fewer_deaths", "tie_more_deaths", "tie_fewer_kills", "low_score"]
  );

  assert.equal(formatPlayerName(""), "Unknown");
  assert.equal(formatPlayerName(null), "Unknown");
  assert.equal(formatPlayerName("abc123"), "abc123");
  assert.equal(formatWeaponName("rail_sniper"), WEAPONS.rail_sniper.name);

  let feed = addKillFeedEntry(
    [],
    { attackerSessionId: "a", eliminatedSessionId: "b", weaponId: "pulse_rifle", shotSequence: 0 },
    1000
  );
  // Duplicate event ignored
  feed = addKillFeedEntry(
    feed,
    { attackerSessionId: "a", eliminatedSessionId: "b", weaponId: "pulse_rifle", shotSequence: 0 },
    1100
  );
  assert.equal(feed.length, 1);

  for (let i = 1; i <= 7; i++) {
    feed = addKillFeedEntry(
      feed,
      { attackerSessionId: "a", eliminatedSessionId: `v${i}`, weaponId: "heavy_rifle", shotSequence: i },
      1000 + i * 100
    );
  }
  assert.equal(feed.length, KILL_FEED_MAX_ENTRIES, "Kill feed must cap at 5 entries");
  assert.equal(feed[0].shotSequence, 7, "Newest entry must appear first");

  // Expire older entries after 5000ms
  const pruned = pruneKillFeedEntries(feed, 1000 + 5 * 100 + KILL_FEED_TTL_MS);
  assert.equal(pruned.length, 2, "Only entries strictly younger than 5s should remain");
  console.log("4. Scoreboard sorting, name fallback & kill feed TTL/cap/dedupe PASSED");
}

console.log("ALL M5.6 KILL FEED & SCORING TESTS PASSED");
