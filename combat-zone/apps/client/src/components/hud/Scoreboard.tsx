import { GAME_CONFIG } from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import { formatPlayerName, rankScoreboardPlayers } from "../../players/scoreboardUtils";
import { StandingsTable } from "./StandingsTable";

export interface ScoreboardProps {
  readonly players: readonly PlayerStateSnapshot[];
  readonly localSessionId: string | null;
}

export function Scoreboard({ players, localSessionId }: ScoreboardProps) {
  return (
    <div className="scoreboard" role="dialog" aria-label="Scoreboard">
      <h2>First to {GAME_CONFIG.matchScoreLimit} kills</h2>
      <StandingsTable
        rows={rankScoreboardPlayers(players).map(({ player, rank }) => ({
          sessionId: player.sessionId,
          rank,
          displayName: player.name || formatPlayerName(player.sessionId),
          kills: player.kills,
          deaths: player.deaths,
          isLocal: player.sessionId === localSessionId,
        }))}
      />
    </div>
  );
}
