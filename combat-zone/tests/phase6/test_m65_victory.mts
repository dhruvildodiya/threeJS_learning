import assert from "node:assert/strict";
import { GAME_CONFIG } from "../../packages/game-config/dist/index.js";
import { MatchResultSchema } from "../../packages/shared/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { evaluateMatchResult } from "../../apps/server/dist/match/VictoryConditionEvaluator.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function makePlayer(id: string, score = 0, kills = score, deaths = 0): PlayerState {
  const p = new PlayerState();
  p.sessionId = id;
  p.isReady = true;
  p.score = score;
  p.kills = kills;
  p.deaths = deaths;
  return p;
}

assert.equal(GAME_CONFIG.matchScoreLimit, 20);

// 1. Empty player list
{
  const res = evaluateMatchResult(new Map(), "TIME_LIMIT");
  assert.equal(res.endReason, "TIME_LIMIT");
  assert.equal(res.outcome, "DRAW");
  assert.deepEqual(res.winnerIds, []);
  assert.deepEqual(res.players, []);
  assert.equal(MatchResultSchema.safeParse(res).success, true);
}

// 2. Single winner by time limit
{
  const players = new Map([
    ["a", makePlayer("a", 8, 8, 3)],
    ["b", makePlayer("b", 12, 12, 2)],
  ]);
  const res = evaluateMatchResult(players, "TIME_LIMIT");
  assert.equal(res.outcome, "WINNER");
  assert.deepEqual(res.winnerIds, ["b"]);
  assert.equal(res.players[0].sessionId, "b");
  assert.equal(res.players[1].sessionId, "a");
}

// 3. Multiple players tied for highest score -> DRAW & all zero -> DRAW
{
  const tied = new Map([
    ["a", makePlayer("a", 10, 10, 2)],
    ["b", makePlayer("b", 10, 10, 4)],
    ["c", makePlayer("c", 5, 5, 5)],
  ]);
  const res = evaluateMatchResult(tied, "TIME_LIMIT");
  assert.equal(res.outcome, "DRAW");
  assert.deepEqual(res.winnerIds, ["a", "b"]);

  const zeros = new Map([
    ["a", makePlayer("a", 0, 0, 0)],
    ["b", makePlayer("b", 0, 0, 0)],
  ]);
  const zeroRes = evaluateMatchResult(zeros, "TIME_LIMIT");
  assert.equal(zeroRes.outcome, "DRAW");
  assert.deepEqual(zeroRes.winnerIds, ["a", "b"]);
}

// 4. Score limit reached & exceeding limit, exact-once completion, immutability, late-join JSON validation & reset
{
  const mm = new MatchManager();
  const players = new Map([
    ["p1", makePlayer("p1", 19)],
    ["p2", makePlayer("p2", 14)],
  ]);
  assert.equal(mm.startCountdown(players, 1000, 5), true);
  assert.equal(mm.updateCountdown(5, 6000, 300), true);
  assert.equal(mm.evaluateScoreLimit(players), null);

  players.get("p1")!.score = 22; // exceeds limit of 20
  const final = mm.evaluateScoreLimit(players);
  assert.ok(final !== null);
  assert.equal(final.endReason, "SCORE_LIMIT");
  assert.equal(final.outcome, "WINNER");
  assert.deepEqual(final.winnerIds, ["p1"]);
  assert.equal(Object.isFrozen(final), true);
  assert.equal(Object.isFrozen(final.winnerIds), true);
  assert.equal(Object.isFrozen(final.players), true);

  // Subsequent mutation & duplicate completion cannot alter result
  players.get("p1")!.score = 99;
  assert.equal(mm.completeMatch("TIME_LIMIT", players), null);
  assert.equal(mm.getFinalResult()!.players[0].score, 22);

  // Simulate late-joining client decoding JSON schema field
  const roundTripped = MatchResultSchema.safeParse(JSON.parse(JSON.stringify(final)));
  assert.equal(roundTripped.success, true);

  // Reset clears previous result
  mm.reset();
  assert.equal(mm.getFinalResult(), null);
  assert.equal(mm.getState(), "WAITING");
}

// 5. Simultaneous score limit & time expiration -> deterministic SCORE_LIMIT precedence
{
  const mm = new MatchManager();
  const players = new Map([
    ["p1", makePlayer("p1", 20)],
    ["p2", makePlayer("p2", 15)],
  ]);
  assert.equal(mm.startCountdown(players, 1000, 5), true);
  assert.equal(mm.updateCountdown(5, 6000, 300), true);
  // Advance full 300s while p1 already hit 20 in same tick
  assert.equal(mm.updateMatchTimer(300, players), true);
  assert.equal(mm.getFinalResult()!.endReason, "SCORE_LIMIT");
  assert.deepEqual(mm.getFinalResult()!.winnerIds, ["p1"]);
}

console.log("ALL M6.5 VICTORY CONDITION & WINNER DETERMINATION TESTS PASSED");
