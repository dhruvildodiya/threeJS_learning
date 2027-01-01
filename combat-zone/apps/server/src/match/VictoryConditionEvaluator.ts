import { GAME_CONFIG } from "@combat-zone/game-config";
import type {
  MatchEndReason,
  MatchOutcome,
  MatchResult,
  MatchResultPlayerStat,
} from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export function hasReachedScoreLimit(
  players: Map<string, PlayerState>,
  scoreLimit: number = GAME_CONFIG.matchScoreLimit
): boolean {
  for (const player of players.values()) {
    if (player.score >= scoreLimit) {
      return true;
    }
  }
  return false;
}

export function evaluateMatchResult(
  players: Map<string, PlayerState>,
  endReason: MatchEndReason,
  /** Kills of both teams in a team match. */
  teamScores: readonly [number, number] | null = null
): MatchResult {
  const stats: MatchResultPlayerStat[] = [];
  for (const player of players.values()) {
    stats.push(
      Object.freeze({
        sessionId: player.sessionId,
        ...(player.name ? { name: player.name } : {}),
        kills: player.kills,
        deaths: player.deaths,
        score: player.score,
        ...(teamScores ? { team: player.team } : {}),
      })
    );
  }

  stats.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (a.deaths !== b.deaths) return a.deaths - b.deaths;
    return a.sessionId.localeCompare(b.sessionId);
  });

  if (stats.length === 0) {
    return Object.freeze({
      endReason,
      outcome: "DRAW" as MatchOutcome,
      winnerIds: Object.freeze([]),
      players: Object.freeze([]),
    });
  }

  if (teamScores) {
    const [one, two] = teamScores;
    // Whoever stays behind wins, whatever the score was.
    const winner =
      endReason === "OPPONENTS_LEFT"
        ? stats[0].team
        : one === two
          ? null
          : one > two
            ? 1
            : 2;
    return Object.freeze({
      endReason,
      outcome: (winner === null ? "DRAW" : "WINNER") as MatchOutcome,
      winnerIds: Object.freeze(
        stats
          .filter(({ team }) => winner === null || team === winner)
          .map(({ sessionId }) => sessionId)
      ),
      players: Object.freeze(stats),
      teamScores: Object.freeze([one, two] as const),
    });
  }

  const highestScore = stats[0].score;
  const winnerIds: string[] = [];
  for (const entry of stats) {
    if (entry.score === highestScore) {
      winnerIds.push(entry.sessionId);
    } else {
      break;
    }
  }

  const outcome: MatchOutcome = winnerIds.length === 1 ? "WINNER" : "DRAW";

  return Object.freeze({
    endReason,
    outcome,
    winnerIds: Object.freeze(winnerIds),
    players: Object.freeze(stats),
  });
}
