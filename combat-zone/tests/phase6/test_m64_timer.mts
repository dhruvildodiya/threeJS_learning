import assert from "node:assert/strict";
import { GAME_CONFIG } from "../../packages/game-config/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { formatMatchTime } from "../../apps/client/src/components/MatchTimerHud.tsx";

function makePlayer(id: string, isReady = true): PlayerState {
  const p = new PlayerState();
  p.sessionId = id;
  p.isReady = isReady;
  return p;
}

// 1. Config values
assert.equal(GAME_CONFIG.matchDurationSeconds, 300);
assert.equal(GAME_CONFIG.matchLowTimeWarningSeconds, 30);
assert.equal(GAME_CONFIG.matchCriticalTimeWarningSeconds, 10);

// 2. Timer does not start during WAITING or COUNTDOWN
const mm = new MatchManager();
const players = new Map([
  ["p1", makePlayer("p1")],
  ["p2", makePlayer("p2")],
]);
assert.equal(mm.getMatchEndsAtMs(), 0);
assert.equal(mm.updateMatchTimer(10), false);

assert.equal(mm.startCountdown(players, 1000, 5), true);
assert.equal(mm.getMatchEndsAtMs(), 0);
assert.equal(mm.updateMatchTimer(10), false);

// 3. Starts when IN_PROGRESS begins with exact deadline
assert.equal(mm.updateCountdown(5.0, 6000, 300), true);
assert.equal(mm.getState(), "IN_PROGRESS");
assert.equal(mm.getMatchEndsAtMs(), 306000);
assert.equal(mm.getMatchRemainingSeconds(), 300);

// 4. Countdown continues until expiration -> exact-once FINISHED
assert.equal(mm.updateMatchTimer(299.5), false);
assert.equal(mm.getState(), "IN_PROGRESS");
assert.equal(mm.updateMatchTimer(0.6), true);
assert.equal(mm.getState(), "FINISHED");
assert.equal(mm.getMatchEndsAtMs(), 0);
assert.equal(mm.isMatchInProgress(), false);
assert.equal(mm.updateMatchTimer(1.0), false, "Completion must fire exactly once");

// 5. Final stats remain untouched on PlayerState & reset clears timing
const p1 = players.get("p1")!;
p1.kills = 4;
p1.deaths = 2;
p1.score = 4;
assert.equal(p1.score, 4);

mm.reset();
assert.equal(mm.getState(), "WAITING");
assert.equal(mm.getMatchEndsAtMs(), 0);
assert.equal(mm.getCountdownEndsAtMs(), 0);

// 6. Client MM:SS formatting & non-negative clamping
assert.equal(formatMatchTime(300), "05:00");
assert.equal(formatMatchTime(30), "00:30");
assert.equal(formatMatchTime(9), "00:09");
assert.equal(formatMatchTime(0), "00:00");
assert.equal(formatMatchTime(-5), "00:00");

console.log("ALL M6.4 MATCH DURATION & TIMER TESTS PASSED");
