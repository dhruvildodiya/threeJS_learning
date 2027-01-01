import { GAME_CONFIG } from "@combat-zone/game-config";
import {
  ALLOWED_MATCH_TRANSITIONS,
  PlayerReadyRequestSchema,
  TEAMS,
  countTeam,
  type GameMode,
  type MatchEndReason,
  type MatchResult,
  type MatchState,
} from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";
import {
  evaluateMatchResult,
  hasReachedScoreLimit,
} from "./VictoryConditionEvaluator.js";

export type MatchTransitionFailureReason =
  | "duplicate_transition"
  | "invalid_transition";

export type MatchTransitionResult =
  | {
      readonly ok: true;
      readonly previousState: MatchState;
      readonly state: MatchState;
    }
  | {
      readonly ok: false;
      readonly reason: MatchTransitionFailureReason;
      readonly state: MatchState;
    };

export type ReadinessFailureReason =
  | "match_not_waiting"
  | "invalid_payload"
  | "duplicate_state";

export type ReadinessUpdateResult =
  | { readonly ok: true; readonly isReady: boolean }
  | { readonly ok: false; readonly reason: ReadinessFailureReason };

export class MatchManager {
  private currentState: MatchState = "WAITING";
  private matchId = 0;
  private countdownRemainingSeconds = 0;
  private countdownEndsAtMs = 0;
  private matchRemainingSeconds = 0;
  private matchEndsAtMs = 0;
  private finalResult: MatchResult | null = null;
  private mode: GameMode = "ffa";
  private teamScores: [number, number] = [0, 0];

  getMode(): GameMode {
    return this.mode;
  }

  /** Only while nobody is playing. */
  setMode(mode: GameMode): boolean {
    if (this.currentState !== "WAITING" || mode === this.mode) {
      return false;
    }
    this.mode = mode;
    this.teamScores = [0, 0];
    return true;
  }

  getTeamScores(): readonly [number, number] {
    return this.teamScores;
  }

  recordTeamKill(team: number): void {
    if (this.mode === "teams" && (team === 1 || team === 2)) {
      this.teamScores[team - 1] += 1;
    }
  }

  getMinPlayers(): number {
    return this.mode === "teams"
      ? GAME_CONFIG.teamSize * TEAMS.length
      : GAME_CONFIG.minPlayersToStart;
  }

  /** Enough to start: in a team match both teams have to be complete. */
  hasFullSides(players: Map<string, PlayerState>): boolean {
    return this.mode === "teams"
      ? TEAMS.every(
          (team) => countTeam(players.values(), team) === GAME_CONFIG.teamSize
        )
      : players.size >= GAME_CONFIG.minPlayersToStart;
  }

  /** Whether anyone is left to play against. */
  hasOpponents(players: Map<string, PlayerState>): boolean {
    return this.mode === "teams"
      ? TEAMS.every((team) => countTeam(players.values(), team) > 0)
      : players.size >= GAME_CONFIG.minPlayersToStart;
  }

  private isLimitReached(
    players: Map<string, PlayerState>,
    scoreLimit: number
  ): boolean {
    return this.mode === "teams"
      ? Math.max(...this.teamScores) >= GAME_CONFIG.teamScoreLimit
      : hasReachedScoreLimit(players, scoreLimit);
  }

  getState(): MatchState {
    return this.currentState;
  }

  getMatchId(): number {
    return this.matchId;
  }

  isMatchInProgress(): boolean {
    return this.currentState === "IN_PROGRESS";
  }

  getCountdownEndsAtMs(): number {
    return this.countdownEndsAtMs;
  }

  getCountdownRemainingSeconds(): number {
    return this.countdownRemainingSeconds;
  }

  getMatchEndsAtMs(): number {
    return this.matchEndsAtMs;
  }

  getMatchRemainingSeconds(): number {
    return this.matchRemainingSeconds;
  }

  getFinalResult(): MatchResult | null {
    return this.finalResult;
  }

  canTransitionTo(nextState: MatchState): boolean {
    if (nextState === this.currentState) {
      return false;
    }
    return ALLOWED_MATCH_TRANSITIONS[this.currentState].includes(nextState);
  }

  transitionTo(nextState: MatchState): MatchTransitionResult {
    if (nextState === this.currentState) {
      return {
        ok: false,
        reason: "duplicate_transition",
        state: this.currentState,
      };
    }

    if (!ALLOWED_MATCH_TRANSITIONS[this.currentState].includes(nextState)) {
      return {
        ok: false,
        reason: "invalid_transition",
        state: this.currentState,
      };
    }

    const previousState = this.currentState;
    this.currentState = nextState;
    if (previousState === "COUNTDOWN" && nextState === "IN_PROGRESS") {
      this.matchId += 1;
      this.teamScores = [0, 0];
    }
    if (nextState !== "COUNTDOWN") {
      this.countdownRemainingSeconds = 0;
      this.countdownEndsAtMs = 0;
    }
    if (nextState !== "IN_PROGRESS") {
      this.matchRemainingSeconds = 0;
      this.matchEndsAtMs = 0;
    }
    if (nextState === "WAITING") {
      this.finalResult = null;
    }
    return {
      ok: true,
      previousState,
      state: this.currentState,
    };
  }

  setPlayerReady(
    player: PlayerState,
    payload: unknown
  ): ReadinessUpdateResult {
    if (this.currentState !== "WAITING") {
      return { ok: false, reason: "match_not_waiting" };
    }

    const parsed = PlayerReadyRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, reason: "invalid_payload" };
    }

    const nextReady = parsed.data.isReady;
    if (player.isReady === nextReady) {
      return { ok: false, reason: "duplicate_state" };
    }

    player.isReady = nextReady;
    return { ok: true, isReady: nextReady };
  }

  evaluateStartEligibility(players: Map<string, PlayerState>): boolean {
    if (this.currentState !== "WAITING") {
      return false;
    }
    if (!this.hasFullSides(players)) {
      return false;
    }
    return this.isEveryoneReady(players);
  }

  /** Nobody starts without a player who is still reconnecting. */
  isEveryoneReady(players: Map<string, PlayerState>): boolean {
    for (const player of players.values()) {
      if (!player.isReady || !player.isConnected) {
        return false;
      }
    }
    return true;
  }

  startCountdown(
    players: Map<string, PlayerState>,
    nowMs: number = Date.now(),
    durationSeconds: number = GAME_CONFIG.matchCountdownSeconds
  ): boolean {
    if (this.currentState !== "WAITING") {
      return false;
    }
    if (!this.evaluateStartEligibility(players)) {
      return false;
    }

    const result = this.transitionTo("COUNTDOWN");
    if (!result.ok) {
      return false;
    }

    const duration = Math.max(0, durationSeconds);
    this.countdownRemainingSeconds = duration;
    this.countdownEndsAtMs = nowMs + duration * 1000;
    return true;
  }

  cancelCountdown(): boolean {
    if (this.currentState !== "COUNTDOWN") {
      return false;
    }
    this.countdownRemainingSeconds = 0;
    this.countdownEndsAtMs = 0;
    const result = this.transitionTo("WAITING");
    return result.ok;
  }

  /**
   * Advances the server-authoritative countdown timer.
   * Starts match duration timer when transitioning COUNTDOWN -> IN_PROGRESS.
   * Returns true exactly once on transition.
   */
  updateCountdown(
    deltaSeconds: number,
    nowMs: number = Date.now(),
    matchDurationSeconds: number = GAME_CONFIG.matchDurationSeconds
  ): boolean {
    if (this.currentState !== "COUNTDOWN") {
      return false;
    }
    this.countdownRemainingSeconds = Math.max(
      0,
      this.countdownRemainingSeconds - Math.max(0, deltaSeconds)
    );
    if (this.countdownRemainingSeconds > 0) {
      return false;
    }

    this.countdownRemainingSeconds = 0;
    this.countdownEndsAtMs = 0;
    const result = this.transitionTo("IN_PROGRESS");
    if (!result.ok) {
      return false;
    }

    const duration = Math.max(0, matchDurationSeconds);
    this.matchRemainingSeconds = duration;
    this.matchEndsAtMs = nowMs + duration * 1000;
    return true;
  }

  completeMatch(
    endReason: MatchEndReason,
    players: Map<string, PlayerState>
  ): MatchResult | null {
    if (this.currentState !== "IN_PROGRESS" || this.finalResult !== null) {
      return null;
    }

    const result = evaluateMatchResult(
      players,
      endReason,
      this.mode === "teams" ? this.teamScores : null
    );
    const transitioned = this.transitionTo("FINISHED");
    if (!transitioned.ok) {
      return null;
    }

    this.finalResult = result;
    return result;
  }

  evaluateScoreLimit(
    players: Map<string, PlayerState>,
    scoreLimit: number = GAME_CONFIG.matchScoreLimit
  ): MatchResult | null {
    if (this.currentState !== "IN_PROGRESS") {
      return null;
    }
    if (!this.isLimitReached(players, scoreLimit)) {
      return null;
    }
    return this.completeMatch("SCORE_LIMIT", players);
  }

  /**
   * Advances the server-authoritative match duration timer.
   * Deterministic precedence: if score limit is already met in the same tick,
   * completes with SCORE_LIMIT instead of TIME_LIMIT.
   * Returns true exactly once when transitioning IN_PROGRESS -> FINISHED.
   */
  updateMatchTimer(
    deltaSeconds: number,
    players?: Map<string, PlayerState>,
    scoreLimit: number = GAME_CONFIG.matchScoreLimit
  ): boolean {
    if (this.currentState !== "IN_PROGRESS") {
      return false;
    }

    if (players && this.isLimitReached(players, scoreLimit)) {
      return this.completeMatch("SCORE_LIMIT", players) !== null;
    }

    this.matchRemainingSeconds = Math.max(
      0,
      this.matchRemainingSeconds - Math.max(0, deltaSeconds)
    );
    if (this.matchRemainingSeconds > 0) {
      return false;
    }

    return (
      this.completeMatch("TIME_LIMIT", players ?? new Map()) !== null
    );
  }

  resetAllReadiness(players: Map<string, PlayerState>): void {
    for (const player of players.values()) {
      if (player.isReady) {
        player.isReady = false;
      }
    }
  }

  reset(): void {
    this.currentState = "WAITING";
    this.matchId = 0;
    this.countdownRemainingSeconds = 0;
    this.countdownEndsAtMs = 0;
    this.matchRemainingSeconds = 0;
    this.matchEndsAtMs = 0;
    this.finalResult = null;
  }
}
