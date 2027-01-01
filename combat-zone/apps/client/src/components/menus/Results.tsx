import { ARENAS } from "@combat-zone/game-config";
import type { MatchResult, RoomSummary } from "@combat-zone/shared";
import { useEffect, useMemo, useState, type RefObject } from "react";
import {
  buildResultsLeaderboardRows,
  resolveMatchResultHeader,
} from "../../players/matchResultsUtils";
import { splitTeams } from "../../players/teams";
import { estimateServerNow } from "../../players/serverClock";
import type { EngineApi } from "../ArenaViewport";
import { StandingsTable } from "../hud/StandingsTable";
import { StagePlates } from "./StagePlates";

export interface ResultsProps {
  readonly room: RoomSummary;
  readonly matchResult: MatchResult;
  readonly engineApiRef: RefObject<EngineApi | null>;
  readonly onRematchVote: (vote: boolean) => void;
  readonly onLeave: () => void;
}

function useSecondsUntil(serverTimeMs: number): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (serverTimeMs <= 0) {
      return;
    }
    const update = () =>
      setSeconds(
        Math.max(0, Math.ceil((serverTimeMs - estimateServerNow()) / 1000))
      );
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [serverTimeMs]);
  return seconds;
}

export function Results({
  room,
  matchResult,
  engineApiRef,
  onRematchVote,
  onLeave,
}: ResultsProps) {
  const localSessionId = room.localPlayer?.sessionId ?? null;
  const hasVoted = room.localPlayer?.rematchVote ?? false;
  const secondsLeft = useSecondsUntil(room.lobbyReturnAtMs);
  const header = useMemo(
    () => resolveMatchResultHeader(matchResult, localSessionId),
    [matchResult, localSessionId]
  );
  const rows = useMemo(
    () => buildResultsLeaderboardRows(matchResult, localSessionId),
    [matchResult, localSessionId]
  );

  const teams = matchResult.teamScores
    ? splitTeams(
        rows,
        matchResult.teamScores,
        rows.find((row) => row.isLocal)?.team ?? 0
      )
    : undefined;

  return (
    <div className="menu-overlay" role="dialog" aria-labelledby="results-title">
      <StagePlates
        engineApiRef={engineApiRef}
        plates={rows.flatMap((row) => {
          const player = room.players.find((p) => p.sessionId === row.sessionId);
          return player
            ? {
                key: row.sessionId,
                name: row.displayName,
                note: player.rematchVote
                  ? "Wants a rematch"
                  : `${row.kills} ${row.kills === 1 ? "kill" : "kills"}`,
                isReady: player.rematchVote,
              }
            : [];
        })}
      />
      <div className="menu-card">
        <h1 id="results-title" className="menu-title results-title">
          {header.variant === "VICTORY" ? (
            <em>{header.title}</em>
          ) : (
            header.title
          )}
        </h1>
        <p className="menu-tagline">{header.endReasonLabel}</p>
        <StandingsTable rows={rows} teams={teams} />
        {room.canRematch && (
          <button
            type="button"
            className={hasVoted ? "secondary" : "menu-primary"}
            onClick={() => onRematchVote(!hasVoted)}
          >
            {hasVoted ? "Cancel rematch" : "Play again"}
          </button>
        )}
        <p className="menu-hint">
          {room.canRematch
            ? `${room.rematchVoteCount} of ${room.rematchRequiredVotes} want a rematch. `
            : ""}
          {!room.isPrivate && room.arena
            ? `Next map: ${ARENAS[room.arena].name}. `
            : ""}
          Back to the lobby in {secondsLeft}.
        </p>
        <nav className="menu-list" aria-label="Results">
          <button type="button" data-back onClick={onLeave}>
            Leave room
          </button>
        </nav>
      </div>
    </div>
  );
}
