import { GAME_CONFIG } from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import { sortScoreboardPlayers } from "../../players/scoreboardUtils";
import { MatchTimerHud } from "../MatchTimerHud";
import { PingHud, type SubscribePing } from "./PingHud";

export interface ScoreHudProps {
  readonly score: number;
  readonly rivals: readonly PlayerStateSnapshot[];
  readonly matchEndsAtMs: number;
  readonly subscribePing: SubscribePing;
}

/** You against everyone else. A single rival gets as much room as you do. */
export function ScoreHud({
  score,
  rivals,
  matchEndsAtMs,
  subscribePing,
}: ScoreHudProps) {
  const ranked = sortScoreboardPlayers(rivals);
  return (
    <div className="score-hud" aria-label="Score">
      <ScoreSide className="score-side score-you" name="You" score={score} />
      <div className="score-clock">
        <MatchTimerHud isActive matchEndsAtMs={matchEndsAtMs} />
        <small>First to {GAME_CONFIG.matchScoreLimit}</small>
        <PingHud subscribe={subscribePing} />
      </div>
      {ranked.length > 1 ? (
        <ol className="score-rivals">
          {ranked.map(({ sessionId, name, score: rivalScore }) => (
            <li key={sessionId}>
              <strong key={rivalScore}>{rivalScore}</strong>
              <span>{name}</span>
            </li>
          ))}
        </ol>
      ) : (
        <ScoreSide
          className="score-side score-rival"
          name={ranked[0]?.name ?? "Nobody"}
          score={ranked[0]?.score ?? 0}
        />
      )}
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
