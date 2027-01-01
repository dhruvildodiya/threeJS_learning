import { GAME_CONFIG } from "@combat-zone/game-config";
import { RematchVoteRequestSchema, type MatchState } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export type RematchVoteFailureReason =
  | "match_not_finished"
  | "reset_in_progress"
  | "unknown_player"
  | "invalid_payload"
  | "duplicate_vote"
  | "no_active_vote";

export interface RematchStatus {
  readonly voteCount: number;
  readonly requiredVotes: number;
  readonly canRematch: boolean;
  readonly approved: boolean;
}

export type RematchVoteResult =
  | {
      readonly ok: true;
      readonly vote: boolean;
      readonly status: RematchStatus;
    }
  | {
      readonly ok: false;
      readonly reason: RematchVoteFailureReason;
    };

export class RematchManager {
  private readonly votes = new Set<string>();
  private isResetting = false;

  constructor(
    private readonly getMinPlayers: () => number = () =>
      GAME_CONFIG.minPlayersToStart
  ) {}

  setVote(
    sessionId: string,
    payload: unknown,
    matchState: MatchState,
    players: Map<string, PlayerState>
  ): RematchVoteResult {
    if (matchState !== "FINISHED") {
      return { ok: false, reason: "match_not_finished" };
    }
    if (this.isResetting) {
      return { ok: false, reason: "reset_in_progress" };
    }
    if (!players.has(sessionId)) {
      return { ok: false, reason: "unknown_player" };
    }

    const parsed = RematchVoteRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, reason: "invalid_payload" };
    }

    const wantsRematch = parsed.data.vote;
    if (wantsRematch) {
      if (this.votes.has(sessionId)) {
        return { ok: false, reason: "duplicate_vote" };
      }
      this.votes.add(sessionId);
    } else {
      if (!this.votes.has(sessionId)) {
        return { ok: false, reason: "no_active_vote" };
      }
      this.votes.delete(sessionId);
    }

    return {
      ok: true,
      vote: wantsRematch,
      status: this.getStatus(matchState, players),
    };
  }

  removePlayer(sessionId: string): boolean {
    return this.votes.delete(sessionId);
  }

  getVote(sessionId: string): boolean {
    return this.votes.has(sessionId);
  }

  isResetInProgress(): boolean {
    return this.isResetting;
  }

  getStatus(
    matchState: MatchState,
    players: Map<string, PlayerState>
  ): RematchStatus {
    let voteCount = 0;
    for (const sessionId of this.votes) {
      if (players.has(sessionId)) {
        voteCount++;
      }
    }

    const requiredVotes = players.size;
    const canRematch =
      matchState === "FINISHED" &&
      requiredVotes >= this.getMinPlayers();
    const approved =
      canRematch && !this.isResetting && voteCount === requiredVotes;

    return {
      voteCount,
      requiredVotes,
      canRematch,
      approved,
    };
  }

  syncPlayerVotes(players: Map<string, PlayerState>): boolean {
    let changed = false;
    for (const [sessionId, player] of players.entries()) {
      const voted = this.votes.has(sessionId);
      if (player.rematchVote !== voted) {
        player.rematchVote = voted;
        changed = true;
      }
    }
    return changed;
  }

  beginReset(): boolean {
    if (this.isResetting) {
      return false;
    }
    this.isResetting = true;
    return true;
  }

  finishReset(): void {
    this.votes.clear();
    this.isResetting = false;
  }

  clear(): void {
    this.votes.clear();
    this.isResetting = false;
  }
}
