import type { MatchResult } from "@combat-zone/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildResultsLeaderboardRows,
  resolveMatchResultHeader,
} from "../players/matchResultsUtils";
import { estimateServerNow } from "../players/serverClock";
import { ResultsLeaderboard } from "./ResultsLeaderboard";

export interface MatchResultsScreenProps {
  readonly matchResult: MatchResult;
  readonly localSessionId: string | null;
  readonly rematchVoteCount?: number;
  readonly rematchRequiredVotes?: number;
  readonly canRematch?: boolean;
  readonly localHasVotedRematch?: boolean;
  readonly onRematchVote?: (vote: boolean) => void;
  readonly lobbyReturnAtMs?: number;
  readonly onLeave?: () => void;
}

const VARIANT_CLASSES = {
  VICTORY: "match-results-panel match-results-victory",
  DEFEAT: "match-results-panel match-results-defeat",
  DRAW: "match-results-panel match-results-draw",
  MATCH_COMPLETE: "match-results-panel match-results-complete",
} as const;

export function MatchResultsScreen({
  matchResult,
  localSessionId,
  rematchVoteCount = 0,
  rematchRequiredVotes = 0,
  canRematch = false,
  localHasVotedRematch = false,
  onRematchVote,
  lobbyReturnAtMs = 0,
  onLeave,
}: MatchResultsScreenProps) {
  const [pendingVote, setPendingVote] = useState<boolean | null>(null);
  const pendingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (pendingVote !== null && localHasVotedRematch === pendingVote) {
      setPendingVote(null);
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    }
  }, [localHasVotedRematch, pendingVote]);

  useEffect(() => {
    setPendingVote(null);
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, [matchResult, canRematch]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, []);

  const [returnSeconds, setReturnSeconds] = useState(0);
  useEffect(() => {
    if (lobbyReturnAtMs <= 0) {
      return;
    }
    const update = () =>
      setReturnSeconds(
        Math.max(0, Math.ceil((lobbyReturnAtMs - estimateServerNow()) / 1000))
      );
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [lobbyReturnAtMs]);

  const header = useMemo(
    () => resolveMatchResultHeader(matchResult, localSessionId),
    [matchResult, localSessionId]
  );

  const rows = useMemo(
    () => buildResultsLeaderboardRows(matchResult, localSessionId),
    [matchResult, localSessionId]
  );

  const handleVoteClick = (nextVote: boolean) => {
    if (!onRematchVote || pendingVote !== null) {
      return;
    }
    if (nextVote && !canRematch) {
      return;
    }
    setPendingVote(nextVote);
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
    }
    pendingTimerRef.current = window.setTimeout(() => {
      setPendingVote(null);
      pendingTimerRef.current = null;
    }, 1500);
    onRematchVote(nextVote);
  };

  const isPending = pendingVote !== null;
  const showWaitingText = !canRematch || localHasVotedRematch;

  return (
    <div
      className="match-results-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-results-title"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className={VARIANT_CLASSES[header.variant]}>
        <header className="match-results-header">
          <div className="match-results-eyebrow">Neon Outpost · Free For All</div>
          <h2 id="match-results-title" className="match-results-title">
            {header.title}
          </h2>
          <p className="match-results-reason">{header.endReasonLabel}</p>
        </header>

        <ResultsLeaderboard rows={rows} />

        {onRematchVote && (
          <footer className="match-results-actions">
            <div className="match-results-vote-meta">
              <span className="match-results-vote-count">
                {rematchVoteCount} / {rematchRequiredVotes} voted
              </span>
              {showWaitingText && (
                <span className="match-results-vote-status">
                  Waiting for players
                </span>
              )}
              <span className="match-results-vote-status">
                Lobby in {returnSeconds}s
              </span>
              {onLeave && (
                <button type="button" className="menu-link" onClick={onLeave}>
                  Leave
                </button>
              )}
            </div>

            {localHasVotedRematch ? (
              <button
                type="button"
                className="rematch-btn rematch-btn-cancel"
                disabled={isPending}
                onClick={() => handleVoteClick(false)}
              >
                Cancel Vote
              </button>
            ) : (
              <button
                type="button"
                className="rematch-btn rematch-btn-play"
                disabled={!canRematch || isPending}
                onClick={() => handleVoteClick(true)}
              >
                Play Again
              </button>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
