import assert from "node:assert/strict";
import { GAME_CONFIG } from "../../packages/game-config/dist/index.js";
import { PlayerReadyRequestSchema } from "../../packages/shared/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, isReady = false): PlayerState {
  const p = new PlayerState();
  p.sessionId = id;
  p.isReady = isReady;
  return p;
}

assert.equal(GAME_CONFIG.minPlayersToStart, 2);
assert.equal(GAME_CONFIG.maxPlayersPerRoom, 4);
assert.equal(PlayerReadyRequestSchema.safeParse({ isReady: true }).success, true);
assert.equal(PlayerReadyRequestSchema.safeParse({ isReady: true, sessionId: "spoof" }).success, false);
assert.equal(PlayerReadyRequestSchema.safeParse({ isReady: true, canStartMatch: true }).success, false);

const mm = new MatchManager();
const players = new Map<string, PlayerState>();

// 1. One player ready alone -> NOT eligible
const p1 = makePlayer("p1");
players.set("p1", p1);
assert.equal(mm.setPlayerReady(p1, { isReady: true }).ok, true);
assert.equal(mm.evaluateStartEligibility(players), false);

// 2. Duplicate & invalid readiness rejected
assert.deepEqual(mm.setPlayerReady(p1, { isReady: true }), { ok: false, reason: "duplicate_state" });
assert.deepEqual(mm.setPlayerReady(p1, { isReady: false, sessionId: "other" }), { ok: false, reason: "invalid_payload" });
assert.equal(p1.isReady, true);

// 3. Second player joins (defaults to not ready) -> NOT eligible until ready
const p2 = makePlayer("p2");
players.set("p2", p2);
assert.equal(p2.isReady, false);
assert.equal(mm.evaluateStartEligibility(players), false);
assert.equal(mm.setPlayerReady(p2, { isReady: true }).ok, true);
assert.equal(mm.evaluateStartEligibility(players), true);

// 4. Player becoming not ready removes eligibility
assert.equal(mm.setPlayerReady(p1, { isReady: false }).ok, true);
assert.equal(mm.evaluateStartEligibility(players), false);
assert.equal(mm.setPlayerReady(p1, { isReady: true }).ok, true);
assert.equal(mm.evaluateStartEligibility(players), true);

// 5. Third & fourth player join -> must all be ready
const p3 = makePlayer("p3");
players.set("p3", p3);
assert.equal(mm.evaluateStartEligibility(players), false);
assert.equal(mm.setPlayerReady(p3, { isReady: true }).ok, true);
assert.equal(mm.evaluateStartEligibility(players), true);

// 6. Disconnecting players drop eligibility when count < 2
players.delete("p3");
players.delete("p2");
assert.equal(mm.evaluateStartEligibility(players), false);

// 7. Reject readiness changes outside WAITING
assert.equal(mm.transitionTo("COUNTDOWN").ok, true);
assert.deepEqual(mm.setPlayerReady(p1, { isReady: false }), { ok: false, reason: "match_not_waiting" });
assert.equal(mm.evaluateStartEligibility(players), false);

// 8. Reset readiness on return to WAITING after FINISHED
assert.equal(mm.transitionTo("IN_PROGRESS").ok, true);
assert.equal(mm.transitionTo("FINISHED").ok, true);
assert.equal(mm.transitionTo("WAITING").ok, true);
mm.resetAllReadiness(players);
assert.equal(p1.isReady, false);

console.log("ALL M6.2 LOBBY READINESS UNIT TESTS PASSED");
