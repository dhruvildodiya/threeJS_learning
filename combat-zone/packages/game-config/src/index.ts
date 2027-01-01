export interface GameConfig {
  readonly minPlayersToStart: number;
  readonly maxPlayersPerRoom: number;
  readonly matchCountdownSeconds: number;
  readonly matchDurationSeconds: number;
  readonly matchScoreLimit: number;
  readonly teamSize: number;
  /** Kills a team needs together. */
  readonly teamScoreLimit: number;
  readonly matchLowTimeWarningSeconds: number;
  readonly matchCriticalTimeWarningSeconds: number;
  readonly startingHealth: number;
  readonly respawnDelaySeconds: number;
}

export const GAME_CONFIG: GameConfig = {
  minPlayersToStart: 2,
  maxPlayersPerRoom: 4,
  matchCountdownSeconds: 5,
  matchDurationSeconds: 300,
  matchScoreLimit: 20,
  teamSize: 2,
  teamScoreLimit: 30,
  matchLowTimeWarningSeconds: 30,
  matchCriticalTimeWarningSeconds: 10,
  startingHealth: 100,
  respawnDelaySeconds: 3,
} as const;

export interface MovementConfig {
  readonly walkSpeed: number;
  readonly sprintSpeed: number;
  readonly crouchSpeed: number;
  readonly jumpImpulse: number;
  readonly gravityY: number;
  readonly capsuleRadius: number;
  readonly standHalfHeight: number;
  readonly crouchHalfHeight: number;
}

export const MOVEMENT_CONFIG: MovementConfig = {
  walkSpeed: 5.0,
  sprintSpeed: 7.0,
  crouchSpeed: 2.5,
  jumpImpulse: 5.5,
  gravityY: -16.0,
  capsuleRadius: 0.35,
  standHalfHeight: 0.55,
  crouchHalfHeight: 0.28,
} as const;

export interface ArenaSpawnConfig {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
}

/** Yaw 0 looks down -Z; every spawn faces the arena centre. */
export const ARENA_SPAWN_POINTS: readonly ArenaSpawnConfig[] = [
  { id: "SPAWN_A_Cyan_NE", x: 25, y: 0.12, z: -25, yaw: Math.PI * 0.75, pitch: 0 },
  { id: "SPAWN_B_Blue_NW", x: -25, y: 0.12, z: -25, yaw: -Math.PI * 0.75, pitch: 0 },
  { id: "SPAWN_C_Orange_SW", x: -25, y: 0.12, z: 25, yaw: -Math.PI * 0.25, pitch: 0 },
  { id: "SPAWN_D_White_SE", x: 25, y: 0.12, z: 25, yaw: Math.PI * 0.25, pitch: 0 },
] as const;

export {
  COMBAT_CONFIG,
  createShotRng,
  getRecoilKick,
  ShotAccuracy,
  type ShooterStance,
} from "./combat.js";

export {
  CROUCH_EYE_HEIGHT,
  depthBelowTop,
  getPeekAngle,
  getPeekAxis,
  getPeekOffset,
  leanCapsule,
  limitPeek,
  PEEK_CLEARANCE,
  STAND_EYE_HEIGHT,
  stepPeek,
  type Vector,
} from "./peek.js";

export {
  WEAPONS,
  WEAPON_LIST,
  type WeaponDefinition,
  type WeaponFireMode,
  type WeaponId,
  type WeaponRangeCategory,
} from "./weapons.js";
