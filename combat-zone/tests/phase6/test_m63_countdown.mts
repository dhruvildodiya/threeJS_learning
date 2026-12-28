import assert from "node:assert/strict";
import { GAME_CONFIG } from "../../packages/game-config/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, isReady = false): PlayerState {
  const p = new PlayerState();
  p.sessionId = id;
  p.isReady = isReady;
  return p;
}

assert.equal(GAME_CONFIG.matchCountdownSeconds, 5);

const mm = new MatchManager();
const players = new Map<string, PlayerState>();
const p1 = makePlayer("p1", true);
players.set("p1", p1);

// 1. Single player cannot start countdown
assert.equal(mm.startCountdown(players, 1000), false);
assert.equal(mm.getState(), "WAITING");

// 2. Two ready players start countdown; duplicate start prevented
const p2 = makePlayer("p2", true);
players.set("p2", p2);
assert.equal(mm.startCountdown(players, 1000), true);
assert.equal(mm.getState(), "COUNTDOWN");
assert.equal(mm.getCountdownEndsAtMs(), 6000);
assert.equal(mm.startCountdown(players, 1100), false, "Duplicate countdown must be prevented");

// 3. Cancel preserves existing players' readiness & prevents timer from completing
assert.equal(mm.updateCountdown(2.0), false);
assert.equal(mm.cancelCountdown(), true);
assert.equal(mm.getState(), "WAITING");
assert.equal(mm.getCountdownEndsAtMs(), 0);
assert.equal(p1.isReady, true);
assert.equal(p2.isReady, true);
assert.equal(mm.updateCountdown(10.0), false, "Cancelled countdown cannot start match");
assert.equal(mm.getState(), "WAITING");

// 4. Restart & complete exactly once
assert.equal(mm.startCountdown(players, 2000), true);
assert.equal(mm.updateCountdown(4.9), false);
assert.equal(mm.getState(), "COUNTDOWN");
assert.equal(mm.updateCountdown(0.2), true);
assert.equal(mm.getState(), "IN_PROGRESS");
assert.equal(mm.getCountdownEndsAtMs(), 0);
assert.equal(mm.isMatchInProgress(), true);
assert.equal(mm.updateCountdown(1.0), false, "Completion must fire only once");

// 5. Disposal cleanup
mm.reset();
assert.equal(mm.getState(), "WAITING");
assert.equal(mm.getCountdownEndsAtMs(), 0);
assert.equal(mm.isMatchInProgress(), false);

console.log("ALL M6.3 MATCH COUNTDOWN UNIT TESTS PASSED");
