import assert from "node:assert/strict";
import { ARENA_SPAWN_POINTS, GAME_CONFIG } from "../../packages/game-config/dist/index.js";
import {
  OWNER_WEAPON_STATE_MESSAGE,
  REMATCH_VOTE_MESSAGE,
  RematchVoteRequestSchema,
} from "../../packages/shared/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { RematchManager } from "../../apps/server/dist/match/RematchManager.js";
import { PlayerInputBuffer } from "../../apps/server/dist/physics/PlayerInputBuffer.js";
import { GameRoom } from "../../apps/server/dist/rooms/GameRoom.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import { ServerRespawnManager } from "../../apps/server/dist/weapons/ServerRespawnManager.js";
import { ServerScoreManager } from "../../apps/server/dist/weapons/ServerScoreManager.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";

function makePlayer(id: string): PlayerState {
  const p = new PlayerState();
  p.sessionId = id;
  p.health = GAME_CONFIG.startingHealth;
  p.maxHealth = GAME_CONFIG.startingHealth;
  p.isAlive = true;
  p.isReady = false;
  p.rematchVote = false;
  return p;
}

// 1. Shared contract validation
assert.equal(REMATCH_VOTE_MESSAGE, "rematch_vote");
assert.equal(RematchVoteRequestSchema.safeParse({ vote: true }).success, true);
assert.equal(RematchVoteRequestSchema.safeParse({ vote: false }).success, true);
assert.equal(RematchVoteRequestSchema.safeParse({ vote: "yes" }).success, false);
assert.equal(RematchVoteRequestSchema.safeParse({ vote: true, extra: 1 }).success, false);
assert.equal(RematchVoteRequestSchema.safeParse({}).success, false);

// 2. RematchManager unit rules: state gating, duplicates, withdrawal, insufficient players, join/disconnect, unanimous approval
{
  const rm = new RematchManager();
  const players = new Map<string, PlayerState>([
    ["p1", makePlayer("p1")],
    ["p2", makePlayer("p2")],
  ]);

  // Reject outside FINISHED
  for (const state of ["WAITING", "COUNTDOWN", "IN_PROGRESS"] as const) {
    const res = rm.setVote("p1", { vote: true }, state, players);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.reason, "match_not_finished");
  }

  // Invalid payload & unknown player
  const badPayload = rm.setVote("p1", { vote: 123 }, "FINISHED", players);
  assert.equal(badPayload.ok, false);
  if (!badPayload.ok) assert.equal(badPayload.reason, "invalid_payload");

  const unknown = rm.setVote("ghost", { vote: true }, "FINISHED", players);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.reason, "unknown_player");

  // Withdraw with no active vote rejected
  const noWithdraw = rm.setVote("p1", { vote: false }, "FINISHED", players);
  assert.equal(noWithdraw.ok, false);
  if (!noWithdraw.ok) assert.equal(noWithdraw.reason, "no_active_vote");

  // First vote accepted, duplicate rejected
  const v1 = rm.setVote("p1", { vote: true }, "FINISHED", players);
  assert.equal(v1.ok, true);
  if (v1.ok) {
    assert.equal(v1.status.voteCount, 1);
    assert.equal(v1.status.requiredVotes, 2);
    assert.equal(v1.status.canRematch, true);
    assert.equal(v1.status.approved, false);
  }
  const dup = rm.setVote("p1", { vote: true }, "FINISHED", players);
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.reason, "duplicate_vote");

  // Sync player vote flags only when changed
  assert.equal(rm.syncPlayerVotes(players), true);
  assert.equal(players.get("p1")!.rematchVote, true);
  assert.equal(players.get("p2")!.rematchVote, false);
  assert.equal(rm.syncPlayerVotes(players), false);

  // Vote withdrawal works
  const wd = rm.setVote("p1", { vote: false }, "FINISHED", players);
  assert.equal(wd.ok, true);
  if (wd.ok) {
    assert.equal(wd.status.voteCount, 0);
    assert.equal(wd.status.approved, false);
  }

  // Re-vote p1, then p3 joins without a vote -> requires 3 votes
  assert.equal(rm.setVote("p1", { vote: true }, "FINISHED", players).ok, true);
  players.set("p3", makePlayer("p3"));
  let status = rm.getStatus("FINISHED", players);
  assert.equal(status.voteCount, 1);
  assert.equal(status.requiredVotes, 3);
  assert.equal(status.approved, false);

  // p2 votes yes -> still 2/3
  const v2 = rm.setVote("p2", { vote: true }, "FINISHED", players);
  assert.equal(v2.ok, true);
  if (v2.ok) assert.equal(v2.status.approved, false);

  // p3 disconnects -> 2/2 remaining voted yes -> approved!
  rm.removePlayer("p3");
  players.delete("p3");
  status = rm.getStatus("FINISHED", players);
  assert.equal(status.voteCount, 2);
  assert.equal(status.requiredVotes, 2);
  assert.equal(status.approved, true);

  // p2 disconnects -> below minPlayers -> NOT approved, canRematch false
  rm.removePlayer("p2");
  players.delete("p2");
  status = rm.getStatus("FINISHED", players);
  assert.equal(status.voteCount, 1);
  assert.equal(status.requiredVotes, 1);
  assert.equal(status.canRematch, false);
  assert.equal(status.approved, false);

  // Exact-once reset guard
  assert.equal(rm.beginReset(), true);
  assert.equal(rm.beginReset(), false);
  const duringReset = rm.setVote("p1", { vote: false }, "FINISHED", players);
  assert.equal(duringReset.ok, false);
  if (!duringReset.ok) assert.equal(duringReset.reason, "reset_in_progress");
  rm.finishReset();
  assert.equal(rm.getVote("p1"), false);
  assert.equal(rm.isResetInProgress(), false);
}

// 3. Full GameRoom integration: vote -> unanimous reset -> stats/weapons/result/readiness reset -> second & third matches -> gameplay gating
{
  const room = new GameRoom();
  const sentMessages: { sessionId: string; type: string; payload: unknown }[] = [];
  const makeClient = (sessionId: string) => ({
    sessionId,
    send(type: string, payload: unknown) {
      sentMessages.push({ sessionId, type, payload });
    },
  });

  const c1 = makeClient("c1");
  const c2 = makeClient("c2");
  const c3 = makeClient("c3");
  // Stub room.clients for owner weapon state delivery
  Object.defineProperty(room, "clients", {
    value: [c1, c2],
    writable: true,
    configurable: true,
  });

  // Initialize room managers directly (no GLB/WASM I/O needed for state reset test)
  type InternalRoom = {
    matchManager: MatchManager;
    rematchManager: RematchManager;
    inputBuffer: PlayerInputBuffer;
    weaponStateManager: ServerWeaponStateManager;
    damageManager: ServerDamageManager;
    respawnManager: ServerRespawnManager;
    scoreManager: ServerScoreManager;
    resetMatchToLobby(): boolean;
    syncMatchSchema(): void;
    updateLobbyEligibility(): void;
  };
  const r = room as unknown as InternalRoom;

  const p1 = makePlayer("c1");
  const p2 = makePlayer("c2");
  room.state.players.set("c1", p1);
  room.state.players.set("c2", p2);
  r.weaponStateManager.addPlayer("c1");
  r.weaponStateManager.addPlayer("c2");
  r.scoreManager.initializePlayer(p1);
  r.scoreManager.initializePlayer(p2);

  // Run 2 consecutive full match cycles
  for (let matchNum = 1; matchNum <= 2; matchNum++) {
    // Gameplay rejected in WAITING
    assert.equal(r.matchManager.isMatchInProgress(), false);

    // Ready up both players -> COUNTDOWN
    assert.equal(r.matchManager.setPlayerReady(p1, { isReady: true }).ok, true);
    assert.equal(r.matchManager.setPlayerReady(p2, { isReady: true }).ok, true);
    r.updateLobbyEligibility();
    assert.equal(r.matchManager.getState(), "COUNTDOWN");
    assert.equal(room.state.matchState, "COUNTDOWN");
    assert.equal(r.matchManager.isMatchInProgress(), false);

    // Complete countdown -> IN_PROGRESS
    assert.equal(r.matchManager.updateCountdown(GAME_CONFIG.matchCountdownSeconds, 10000 * matchNum, GAME_CONFIG.matchDurationSeconds), true);
    r.syncMatchSchema();
    assert.equal(room.state.matchState, "IN_PROGRESS");
    assert.equal(r.matchManager.isMatchInProgress(), true);

    // Dirty player stats, health, weapons, inputs, respawns, positions
    p1.kills = 20;
    p1.deaths = 4;
    p1.score = 20;
    p1.health = 35;
    p1.isAlive = true;
    p1.positionX = 99;
    p1.velocityY = 12;
    p1.lastProcessedInputSequence = 42;
    p2.kills = 7;
    p2.deaths = 20;
    p2.score = 7;
    p2.health = 0;
    p2.isAlive = false;
    p2.isCrouching = true;
    r.respawnManager.scheduleRespawn("c2", 3);
    r.inputBuffer.handleInput("c1", {
      sequence: 10,
      forward: 1,
      right: 0,
      yaw: 0,
      pitch: 0,
      isSprinting: true,
      isCrouching: false,
      jump: true,
    });
    // Switch weapon and fire to dirty ammo/reload/cooldown
    assert.equal(
      r.weaponStateManager.handleSwitchRequest("c1", { weaponId: "rail_sniper" }, true, 10000 * matchNum).accepted,
      true
    );
    assert.equal(
      r.weaponStateManager.handleFireRequest(
        "c1",
        { shotSequence: 1, yaw: 0, pitch: 0, isNewTriggerPress: true },
        p1,
        10000 * matchNum
      ).accepted,
      true
    );

    // Reach score limit -> FINISHED
    const finalResult = r.matchManager.evaluateScoreLimit(room.state.players);
    assert.ok(finalResult !== null);
    assert.equal(finalResult.endReason, "SCORE_LIMIT");
    r.respawnManager.clear();
    r.inputBuffer.clear();
    r.syncMatchSchema();
    assert.equal(room.state.matchState, "FINISHED");
    assert.equal(r.matchManager.isMatchInProgress(), false);
    assert.ok(room.state.matchResultJson.length > 0);
    assert.equal(room.state.rematchVoteCount, 0);
    assert.equal(room.state.rematchRequiredVotes, 2);
    assert.equal(room.state.canRematch, true);

    // Unanimous rematch voting
    const vote1 = r.rematchManager.setVote("c1", { vote: true }, r.matchManager.getState(), room.state.players);
    assert.equal(vote1.ok, true);
    r.syncMatchSchema();
    assert.equal(room.state.rematchVoteCount, 1);
    assert.equal(p1.rematchVote, true);
    assert.equal(p2.rematchVote, false);

    // Duplicate vote rejected
    assert.equal(
      r.rematchManager.setVote("c1", { vote: true }, r.matchManager.getState(), room.state.players).ok,
      false
    );

    // Join c3 mid-vote -> no vote, required becomes 3, then leave -> 1/2
    room.state.players.set("c3", makePlayer("c3"));
    r.syncMatchSchema();
    assert.equal(room.state.rematchRequiredVotes, 3);
    assert.equal(room.state.rematchVoteCount, 1);
    assert.equal(room.state.players.get("c3")!.rematchVote, false);
    r.rematchManager.removePlayer("c3");
    room.state.players.delete("c3");
    r.syncMatchSchema();
    assert.equal(room.state.rematchRequiredVotes, 2);

    // Second vote approves rematch
    const vote2 = r.rematchManager.setVote("c2", { vote: true }, r.matchManager.getState(), room.state.players);
    assert.equal(vote2.ok, true);
    if (vote2.ok) assert.equal(vote2.status.approved, true);

    sentMessages.length = 0;
    assert.equal(r.resetMatchToLobby(), true);
    // Exact-once: second call in WAITING rejected
    assert.equal(r.resetMatchToLobby(), false);

    // Verify complete reset
    assert.equal(room.state.matchState, "WAITING");
    assert.equal(room.state.matchResultJson, "");
    assert.equal(room.state.matchEndReason, "");
    assert.equal(room.state.matchOutcome, "");
    assert.equal(room.state.countdownEndsAtMs, 0);
    assert.equal(room.state.matchEndsAtMs, 0);
    assert.equal(room.state.canStartMatch, false);
    assert.equal(room.state.rematchVoteCount, 0);
    assert.equal(room.state.canRematch, false);

    for (const [idx, p] of [p1, p2].entries()) {
      const expectedSpawn = ARENA_SPAWN_POINTS[idx];
      assert.equal(p.isReady, false);
      assert.equal(p.rematchVote, false);
      assert.equal(p.kills, 0);
      assert.equal(p.deaths, 0);
      assert.equal(p.score, 0);
      assert.equal(p.health, GAME_CONFIG.startingHealth);
      assert.equal(p.isAlive, true);
      assert.equal(p.isCrouching, false);
      assert.equal(p.velocityY, 0);
      assert.equal(p.lastProcessedInputSequence, -1);
      assert.equal(p.positionX, expectedSpawn.x);
      assert.equal(p.positionY, expectedSpawn.y);
      assert.equal(p.positionZ, expectedSpawn.z);
      assert.equal(p.equippedWeaponId, "pulse_rifle");
      assert.equal(p.isReloading, false);
    }

    // Verify weapon ammo & shot sequence reset and owner snapshots sent
    const c1Snap = r.weaponStateManager.getOwnerSnapshot("c1");
    assert.ok(c1Snap !== null);
    assert.equal(c1Snap.equippedWeaponId, "pulse_rifle");
    const sniper = c1Snap.weapons.find((w) => w.weaponId === "rail_sniper");
    assert.ok(sniper !== undefined);
    assert.equal(sniper.ammoInMagazine, 5);
    assert.equal(sentMessages.filter((m) => m.type === OWNER_WEAPON_STATE_MESSAGE).length, 2);

    // Ensure score manager accepts new eliminations after reset
    assert.equal(
      r.scoreManager.recordElimination(
        { attackerSessionId: "c1", eliminatedSessionId: "c2", weaponId: "pulse_rifle", shotSequence: 1 },
        room.state.players
      ),
      true
    );
    assert.equal(p1.score, 1);
    r.scoreManager.initializePlayer(p1);
    r.scoreManager.initializePlayer(p2);

    // Unused helper reference check
    void c3;
  }

  room.onDispose();
}

console.log("ALL M6.7 REMATCH VOTING & LOBBY RESET TESTS PASSED");
