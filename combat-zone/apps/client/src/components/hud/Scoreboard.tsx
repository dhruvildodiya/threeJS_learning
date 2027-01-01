import type { GameMode, PlayerStateSnapshot } from "@combat-zone/shared";
import { formatPlayerName, rankScoreboardPlayers } from "../../players/scoreboardUtils";
import { describeGoal, splitTeams } from "../../players/teams";
import { StandingsTable } from "./StandingsTable";

export interface ScoreboardProps {
  readonly players: readonly PlayerStateSnapshot[];
  readonly localSessionId: string | null;
  readonly mode: GameMode;
  readonly teamScores: readonly [number, number];
}

export function Scoreboard({
  players,
  localSessionId,
  mode,
  teamScores,
}: ScoreboardProps) {
  const rows = rankScoreboardPlayers(players).map(({ player, rank }) => ({
    sessionId: player.sessionId,
    rank,
    displayName: player.name || formatPlayerName(player.sessionId),
    kills: player.kills,
    deaths: player.deaths,
    isLocal: player.sessionId === localSessionId,
    team: player.team,
  }));
  const localTeam = rows.find((row) => row.isLocal)?.team ?? 0;
  return (
    <div className="scoreboard" role="dialog" aria-label="Scoreboard">
      <h2>{describeGoal(mode)}</h2>
      <StandingsTable
        rows={rows}
        teams={
          mode === "teams" ? splitTeams(rows, teamScores, localTeam) : undefined
        }
      />
    </div>
  );
}
