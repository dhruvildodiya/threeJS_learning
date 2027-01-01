import type { MatchEndReason, MatchResult, MatchState } from "@combat-zone/shared";
import { formatPlayerName } from "./scoreboardUtils";

export type MatchResultHeaderVariant =
  | "VICTORY"
  | "DEFEAT"
  | "DRAW"
  | "MATCH_COMPLETE";

export interface MatchResultHeaderInfo {
  readonly variant: MatchResultHeaderVariant;
  readonly title: "VICTORY" | "DEFEAT" | "DRAW" | "MATCH COMPLETE";
  readonly endReasonLabel: string;
}

export interface ResultsLeaderboardRow {
  readonly sessionId: string;
  readonly displayName: string;
  readonly rank: number;
  readonly kills: number;
  readonly deaths: number;
  readonly score: number;
  readonly isLocal: boolean;
  readonly isWinner: boolean;
  readonly isFirstPlace: boolean;
  /** Missing when everyone played for themselves. */
  readonly team?: number;
}

const END_REASON_LABELS: Readonly<Record<MatchEndReason, string>> = {
  TIME_LIMIT: "Time limit reached",
  SCORE_LIMIT: "Score limit reached",
  OPPONENTS_LEFT: "Opponents left the match",
};

export function formatMatchEndReason(endReason: MatchEndReason): string {
  return END_REASON_LABELS[endReason];
}

export function shouldShowMatchResults(
  isMultiplayerConnected: boolean,
  matchState: MatchState,
  matchResult: MatchResult | null
): matchResult is MatchResult {
  return isMultiplayerConnected && matchState === "FINISHED" && matchResult !== null;
}

export function resolveMatchResultHeader(
  matchResult: MatchResult,
  localSessionId: string | null | undefined
): MatchResultHeaderInfo {
  const endReasonLabel = formatMatchEndReason(matchResult.endReason);
  const hasLocalId = typeof localSessionId === "string" && localSessionId.length > 0;
  const localInResults =
    hasLocalId &&
    matchResult.players.some((player) => player.sessionId === localSessionId);

  if (!localInResults) {
    return {
      variant: "MATCH_COMPLETE",
      title: "MATCH COMPLETE",
      endReasonLabel,
    };
  }

  const isWinner = matchResult.winnerIds.includes(localSessionId);

  if (!isWinner) {
    return {
      variant: "DEFEAT",
      title: "DEFEAT",
      endReasonLabel,
    };
  }

  if (matchResult.outcome === "DRAW" && matchResult.winnerIds.length > 1) {
    return {
      variant: "DRAW",
      title: "DRAW",
      endReasonLabel,
    };
  }

  if (matchResult.outcome === "WINNER" &&
    (matchResult.teamScores || matchResult.winnerIds.length === 1)) {
    return {
      variant: "VICTORY",
      title: "VICTORY",
      endReasonLabel,
    };
  }

  return {
    variant: matchResult.outcome === "DRAW" ? "DRAW" : "DEFEAT",
    title: matchResult.outcome === "DRAW" ? "DRAW" : "DEFEAT",
    endReasonLabel,
  };
}

export function buildResultsLeaderboardRows(
  matchResult: MatchResult,
  localSessionId: string | null | undefined
): ResultsLeaderboardRow[] {
  const winnerSet = new Set(matchResult.winnerIds);
  const rows: ResultsLeaderboardRow[] = [];

  for (let index = 0; index < matchResult.players.length; index++) {
    const player = matchResult.players[index];
    const previous = index > 0 ? rows[index - 1] : undefined;
    const rank =
      previous !== undefined && previous.score === player.score
        ? previous.rank
        : index + 1;

    rows.push({
      sessionId: player.sessionId,
      displayName: player.name || formatPlayerName(player.sessionId),
      rank,
      kills: player.kills,
      deaths: player.deaths,
      score: player.score,
      isLocal:
        typeof localSessionId === "string" &&
        localSessionId.length > 0 &&
        player.sessionId === localSessionId,
      isWinner: winnerSet.has(player.sessionId),
      isFirstPlace: rank === 1,
      ...(player.team ? { team: player.team } : {}),
    });
  }

  return rows;
}
