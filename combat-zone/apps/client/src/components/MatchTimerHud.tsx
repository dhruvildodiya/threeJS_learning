import { GAME_CONFIG } from "@combat-zone/game-config";
import { useEffect, useState } from "react";
import { estimateServerNow } from "../players/serverClock";

export interface MatchTimerHudProps {
  readonly isActive: boolean;
  readonly matchEndsAtMs: number;
}

export function formatMatchTime(remainingSeconds: number): string {
  const clamped = Math.max(0, Math.floor(remainingSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function MatchTimerHud({
  isActive,
  matchEndsAtMs,
}: MatchTimerHudProps) {
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  useEffect(() => {
    if (!isActive || matchEndsAtMs <= 0) {
      setRemainingSeconds(0);
      return;
    }

    const update = () => {
      const remaining = Math.max(
        0,
        Math.ceil((matchEndsAtMs - estimateServerNow()) / 1000)
      );
      setRemainingSeconds(remaining);
    };

    update();
    const timer = window.setInterval(update, 200);
    return () => window.clearInterval(timer);
  }, [isActive, matchEndsAtMs]);

  if (!isActive || matchEndsAtMs <= 0) {
    return null;
  }

  const timerClass =
    remainingSeconds <= GAME_CONFIG.matchCriticalTimeWarningSeconds
      ? "match-timer-hud match-timer-critical"
      : remainingSeconds <= GAME_CONFIG.matchLowTimeWarningSeconds
        ? "match-timer-hud match-timer-low"
        : "match-timer-hud";

  return (
    <div className={timerClass} role="timer" aria-label="Match Time Remaining">
      {formatMatchTime(remainingSeconds)}
    </div>
  );
}
