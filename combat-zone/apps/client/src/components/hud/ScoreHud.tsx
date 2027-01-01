import { GAME_CONFIG } from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import { sortScoreboardPlayers } from "../../players/scoreboardUtils";
import { MatchTimerHud } from "../MatchTimerHud";
import { PingHud, type SubscribePing } from "./PingHud";

interface TeamScore {
  readonly title: string;
  readonly score: number;
}

export interface ScoreHudProps {
  readonly score: number;
  readonly rivals: readonly PlayerStateSnapshot[];
  /** Your team and the opponents, in a team match. */
  readonly teams: readonly [TeamScore, TeamScore] | null;
  readonly matchEndsAtMs: number;
  readonly subscribePing: SubscribePing;
}

/** You against everyone else. A single rival gets as much room as you do. */
export function ScoreHud({
  score,
  rivals,
  teams,
  matchEndsAtMs,
  subscribePing,
}: ScoreHudProps) {
  const ranked = sortScoreboardPlayers(rivals);
  const limit = teams
    ? GAME_CONFIG.teamScoreLimit
    : GAME_CONFIG.matchScoreLimit;
  const [own, other] = teams ?? [
    { title: "You", score },
    { title: ranked[0]?.name ?? "Nobody", score: ranked[0]?.score ?? 0 },
  ];
  return (
    <div className="score-hud" aria-label="Score">
      <ScoreSide
        className="score-side score-you"
        name={own.title}
        score={own.score}
        limit={limit}
      />
      <div className="score-clock">
        <MatchTimerHud isActive matchEndsAtMs={matchEndsAtMs} />
        <small>First to {limit}</small>
        <PingHud subscribe={subscribePing} />
      </div>
      {!teams && ranked.length > 1 ? (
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
          name={other.title}
          score={other.score}
          limit={limit}
        />
      )}
    </div>
  );
}

function ScoreSide({
  className,
  name,
  score,
  limit,
}: {
  readonly className: string;
  readonly name: string;
  readonly score: number;
  readonly limit: number;
}) {
  const share = Math.min(1, score / limit);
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
