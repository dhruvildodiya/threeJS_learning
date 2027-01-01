import type { KillFeedEntry } from "../../players/scoreboardUtils";
import { WeaponIcon } from "./WeaponIcon";

export interface KillFeedProps {
  readonly entries: readonly KillFeedEntry[];
  readonly localSessionId: string | null;
  readonly isTeammate: (sessionId: string) => boolean;
  readonly nameOf: (sessionId: string) => string;
}

export function KillFeed({
  entries,
  localSessionId,
  isTeammate,
  nameOf,
}: KillFeedProps) {
  const player = (sessionId: string) => (
    <span
      className={
        sessionId === localSessionId
          ? "kill-feed-you"
          : isTeammate(sessionId)
            ? "kill-feed-mate"
            : undefined
      }
    >
      {nameOf(sessionId)}
    </span>
  );
  return (
    <ol className="kill-feed" aria-label="Kills" aria-live="polite">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className={
            entry.attackerSessionId === localSessionId ||
            entry.eliminatedSessionId === localSessionId
              ? "kill-feed-local"
              : undefined
          }
        >
          {player(entry.attackerSessionId)}
          <span className="kill-feed-means" title={entry.weaponName}>
            <WeaponIcon weaponId={entry.weaponId} />
            {entry.isHeadshot && <HeadshotIcon />}
          </span>
          {player(entry.eliminatedSessionId)}
        </li>
      ))}
    </ol>
  );
}

export function HeadshotIcon() {
  return (
    <svg className="headshot-icon" viewBox="0 0 20 20" role="img" aria-label="Headshot">
      <circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="10" cy="10" r="2" fill="currentColor" />
      <path
        d="M10 0v5M10 15v5M0 10h5M15 10h5"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}
