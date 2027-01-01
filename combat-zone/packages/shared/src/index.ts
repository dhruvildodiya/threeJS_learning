import type { ArenaIdContract } from "./arena.js";
import type { GameMode } from "./gameMode.js";
import type { MatchResult, MatchState } from "./matchState.js";

export const GAME_ROOM_NAME = "game_room" as const;

/** Answers with the id of the running server; a restart changes it. */
export const SERVER_ID_PATH = "/server-id" as const;

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface PlayerStateSnapshot {
  readonly sessionId: string;
  readonly name: string;
  readonly characterId: number;
  readonly isSpawnProtected: boolean;
  readonly joinedAt: number;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly velocityZ: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly health: number;
  readonly maxHealth: number;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
  /** Leaning, as far as the walls allow: -1 fully left, 1 fully right. */
  readonly peek: number;
  readonly isGrounded: boolean;
  readonly isAlive: boolean;
  readonly lastProcessedInputSequence: number;
  readonly equippedWeaponId: string;
  readonly isReloading: boolean;
  readonly kills: number;
  readonly deaths: number;
  readonly score: number;
  readonly isReady: boolean;
  /** False while their place is held after a lost connection. */
  readonly isConnected: boolean;
  readonly rematchVote: boolean;
  /** 1 or 2, or 0 while everyone plays for themselves. */
  readonly team: number;
}

export interface RoomSummary {
  readonly roomId: string;
  readonly playerCount: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly matchId: number;
  readonly matchState: MatchState;
  readonly canStartMatch: boolean;
  readonly countdownEndsAtMs: number;
  readonly matchEndsAtMs: number;
  readonly serverTimeMs: number;
  readonly serverTick: number;
  readonly lobbyReturnAtMs: number;
  readonly matchResult: MatchResult | null;
  readonly rematchVoteCount: number;
  readonly rematchRequiredVotes: number;
  readonly canRematch: boolean;
  readonly mode: GameMode;
  /** Null for the moment between joining and the first update. */
  readonly arena: ArenaIdContract | null;
  /** Only friends' rooms can change the mode, and only their host. */
  readonly isPrivate: boolean;
  readonly hostId: string;
  /** Kills of team 1 and team 2; players who left still count. */
  readonly teamScores: readonly [number, number];
  readonly localPlayer: PlayerStateSnapshot | null;
  readonly remotePlayers: readonly PlayerStateSnapshot[];
  readonly players: readonly PlayerStateSnapshot[];
}

export {
  areTeammates,
  countTeam,
  GAME_MODE_MESSAGE,
  GAME_MODES,
  GameModeRequestSchema,
  GameModeSchema,
  TEAM_MESSAGE,
  TeamRequestSchema,
  TEAMS,
  type GameMode,
  type Team,
} from "./gameMode.js";
export { PLAYER_NAME_MAX_LENGTH, sanitizePlayerName } from "./playerName.js";
export {
  CHARACTER_COUNT,
  ROOM_CODE_LENGTH,
  createRoomCode,
  parseRoomCode,
} from "./roomCode.js";

export {
  ALLOWED_MATCH_TRANSITIONS,
  MATCH_END_REASONS,
  MATCH_OUTCOMES,
  MATCH_STATES,
  MatchEndReasonSchema,
  MatchOutcomeSchema,
  MatchResultPlayerStatSchema,
  MatchResultSchema,
  MatchStateSchema,
  PLAYER_READY_MESSAGE,
  PlayerReadyRequestSchema,
  REMATCH_VOTE_MESSAGE,
  RematchVoteRequestSchema,
  type MatchEndReason,
  type MatchOutcome,
  type MatchResult,
  type MatchResultPlayerStat,
  type MatchState,
  type PlayerReadyRequest,
  type RematchVoteRequest,
} from "./matchState.js";

export {
  CAMERA_MAX_PITCH,
  CAMERA_MIN_PITCH,
  MOVEMENT_INPUT_MESSAGE,
  MovementInputSchema,
  normalizeYawAngle,
  type MovementInput,
} from "./movementInput.js";

export {
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  PLAYER_RESPAWNED_MESSAGE,
  SHOT_HIT_CONFIRMED_MESSAGE,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  WeaponFireRequestSchema,
  WeaponIdSchema,
  WeaponReloadRequestSchema,
  WeaponSwitchRequestSchema,
  type EnvironmentShotHitResult,
  type MissShotHitResult,
  type OwnerWeaponEntry,
  type OwnerWeaponStateSnapshot,
  type PlayerDamagedEvent,
  type PlayerEliminatedEvent,
  type PlayerRespawnedEvent,
  type PlayerShotHitResult,
  type ShotHitBase,
  type ShotHitConfirmedEvent,
  type ShotHitResult,
  type WeaponFireRequest,
  type WeaponIdContract,
  type WeaponReloadRequest,
  type WeaponShotEvent,
  type WeaponSwitchRequest,
} from "./weaponState.js";

export { ARENA_MESSAGE, ArenaIdSchema, ArenaRequestSchema, type ArenaIdContract } from "./arena.js";
