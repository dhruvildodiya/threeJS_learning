import { GAME_CONFIG } from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import { sortScoreboardPlayers } from "../../players/scoreboardUtils";
import { MatchTimerHud } from "../MatchTimerHud";

export interface ScoreHudProps {
  readonly score: number;
  readonly rivals: readonly PlayerStateSnapshot[];
  readonly matchEndsAtMs: number;
}

/** You against the best of the others, racing outwards to the score limit. */
export function ScoreHud({ score, rivals, matchEndsAtMs }: ScoreHudProps) {
  const rival = sortScoreboardPlayers(rivals)[0];
  return (
    <div className="score-hud" aria-label="Score">
      <ScoreSide className="score-side score-you" name="You" score={score} />
      <div className="score-clock">
        <MatchTimerHud isActive matchEndsAtMs={matchEndsAtMs} />
        <small>First to {GAME_CONFIG.matchScoreLimit}</small>
      </div>
      <ScoreSide
        className="score-side score-rival"
        name={rival?.name ?? "Nobody"}
        score={rival?.score ?? 0}
      />
    </div>
  );
}

function ScoreSide({
  className,
  name,
  score,
}: {
  readonly className: string;
  readonly name: string;
  readonly score: number;
}) {
  const share = Math.min(1, score / GAME_CONFIG.matchScoreLimit);
  return (
    <div className={className}>
      <span>{name}</span>
      <strong key={score}>{score}</strong>
      <div className="score-track">
        <div style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}
