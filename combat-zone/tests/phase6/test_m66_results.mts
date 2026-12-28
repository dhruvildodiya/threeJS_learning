import assert from "node:assert/strict";
import type { MatchResult } from "../../packages/shared/dist/index.js";
import {
  buildResultsLeaderboardRows,
  formatMatchEndReason,
  resolveMatchResultHeader,
  shouldShowMatchResults,
} from "../../apps/client/src/players/matchResultsUtils.js";

function freezeResult(result: MatchResult): MatchResult {
  return Object.freeze({
    ...result,
    winnerIds: Object.freeze([...result.winnerIds]),
    players: Object.freeze(result.players.map((p) => Object.freeze({ ...p }))),
  });
}

// 1. Visibility only during FINISHED with valid matchResult and active multiplayer connection
{
  const result = freezeResult({
    endReason: "SCORE_LIMIT",
    outcome: "WINNER",
    winnerIds: ["p1"],
    players: [{ sessionId: "p1", kills: 20, deaths: 2, score: 20 }],
  });

  assert.equal(shouldShowMatchResults(true, "WAITING", result), false);
  assert.equal(shouldShowMatchResults(true, "COUNTDOWN", result), false);
  assert.equal(shouldShowMatchResults(true, "IN_PROGRESS", result), false);
  assert.equal(shouldShowMatchResults(true, "FINISHED", null), false);
  assert.equal(shouldShowMatchResults(false, "FINISHED", result), false);
  assert.equal(shouldShowMatchResults(true, "FINISHED", result), true);
}

// 2. End reason labels
assert.equal(formatMatchEndReason("TIME_LIMIT"), "Time limit reached");
assert.equal(formatMatchEndReason("SCORE_LIMIT"), "Score limit reached");

// 3. Local player victory
{
  const result = freezeResult({
    endReason: "SCORE_LIMIT",
    outcome: "WINNER",
    winnerIds: ["p1"],
    players: [
      { sessionId: "p1", kills: 20, deaths: 3, score: 20 },
      { sessionId: "p2", kills: 12, deaths: 8, score: 12 },
    ],
  });

  const header = resolveMatchResultHeader(result, "p1");
  assert.equal(header.variant, "VICTORY");
  assert.equal(header.title, "VICTORY");
  assert.equal(header.endReasonLabel, "Score limit reached");

  const rows = buildResultsLeaderboardRows(result, "p1");
  assert.equal(rows[0].isLocal, true);
  assert.equal(rows[0].isWinner, true);
  assert.equal(rows[0].isFirstPlace, true);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[1].isLocal, false);
  assert.equal(rows[1].isWinner, false);
  assert.equal(rows[1].rank, 2);
}

// 4. Local player defeat
{
  const result = freezeResult({
    endReason: "TIME_LIMIT",
    outcome: "WINNER",
    winnerIds: ["p1"],
    players: [
      { sessionId: "p1", kills: 15, deaths: 4, score: 15 },
      { sessionId: "p2", kills: 9, deaths: 7, score: 9 },
    ],
  });

  const header = resolveMatchResultHeader(result, "p2");
  assert.equal(header.variant, "DEFEAT");
  assert.equal(header.title, "DEFEAT");
  assert.equal(header.endReasonLabel, "Time limit reached");

  const rows = buildResultsLeaderboardRows(result, "p2");
  assert.equal(rows[0].isLocal, false);
  assert.equal(rows[0].isWinner, true);
  assert.equal(rows[1].isLocal, true);
  assert.equal(rows[1].isWinner, false);
}

// 5. Local player draw (tied winners) & shared rank numbers
{
  const result = freezeResult({
    endReason: "TIME_LIMIT",
    outcome: "DRAW",
    winnerIds: ["p1", "p2"],
    players: [
      { sessionId: "p1", kills: 10, deaths: 2, score: 10 },
      { sessionId: "p2", kills: 10, deaths: 5, score: 10 },
      { sessionId: "p3", kills: 6, deaths: 7, score: 6 },
      { sessionId: "p4", kills: 6, deaths: 9, score: 6 },
    ],
  });

  const header = resolveMatchResultHeader(result, "p2");
  assert.equal(header.variant, "DRAW");
  assert.equal(header.title, "DRAW");

  const rows = buildResultsLeaderboardRows(result, "p2");
  assert.deepEqual(
    rows.map((r) => r.rank),
    [1, 1, 3, 3]
  );
  assert.deepEqual(
    rows.map((r) => r.isWinner),
    [true, true, false, false]
  );
  assert.deepEqual(
    rows.map((r) => r.isFirstPlace),
    [true, true, false, false]
  );
  assert.equal(rows[1].isLocal, true);
  // Non-tied loser in a draw match sees DEFEAT
  assert.equal(resolveMatchResultHeader(result, "p3").title, "DEFEAT");
}

// 6. Local player not present in results (late-joining client) & null session ID
{
  const result = freezeResult({
    endReason: "SCORE_LIMIT",
    outcome: "WINNER",
    winnerIds: ["p1"],
    players: [
      { sessionId: "p1", kills: 20, deaths: 1, score: 20 },
      { sessionId: "p2", kills: 8, deaths: 6, score: 8 },
    ],
  });

  assert.equal(shouldShowMatchResults(true, "FINISHED", result), true);
  assert.equal(resolveMatchResultHeader(result, "late-joiner").title, "MATCH COMPLETE");
  assert.equal(resolveMatchResultHeader(result, "late-joiner").variant, "MATCH_COMPLETE");
  assert.equal(resolveMatchResultHeader(result, null).title, "MATCH COMPLETE");

  const rows = buildResultsLeaderboardRows(result, "late-joiner");
  assert.equal(rows.length, 2);
  assert.equal(rows.every((r) => !r.isLocal), true);
}

// 7. Empty result
{
  const emptyResult = freezeResult({
    endReason: "TIME_LIMIT",
    outcome: "DRAW",
    winnerIds: [],
    players: [],
  });

  const header = resolveMatchResultHeader(emptyResult, "p1");
  assert.equal(header.variant, "MATCH_COMPLETE");
  assert.equal(header.title, "MATCH COMPLETE");
  assert.equal(header.endReasonLabel, "Time limit reached");
  assert.deepEqual(buildResultsLeaderboardRows(emptyResult, "p1"), []);
}

// 8. Preserves exact server ordering (does not re-sort on client)
{
  const result = freezeResult({
    endReason: "TIME_LIMIT",
    outcome: "WINNER",
    winnerIds: ["p2"],
    players: [
      { sessionId: "z-first", kills: 5, deaths: 0, score: 12 },
      { sessionId: "a-second", kills: 8, deaths: 1, score: 12 },
      { sessionId: "m-third", kills: 2, deaths: 4, score: 3 },
    ],
  });

  const rows = buildResultsLeaderboardRows(result, "a-second");
  assert.deepEqual(
    rows.map((r) => r.sessionId),
    ["z-first", "a-second", "m-third"]
  );
  assert.deepEqual(
    rows.map((r) => r.rank),
    [1, 1, 3]
  );
}

console.log("ALL M6.6 MATCH RESULTS & LEADERBOARD TESTS PASSED");
