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

/**
 * Rapier also calls a player grounded who only brushes a wall in mid-air, which
 * let them climb it by tapping jump. So a ball slimmer than the player is also
 * dropped from the feet: it misses walls and lands on whatever carries them.
 * The reach allows for the edge of a crate and Rapier's gap above the floor.
 */
export const GROUND_PROBE = { radius: 0.3, reach: 0.17 } as const;

export interface ArenaSpawnConfig {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
}

export const ARENA_IDS = ["neon_outpost", "freight_depot"] as const;
export type ArenaId = (typeof ARENA_IDS)[number];
export const DEFAULT_ARENA_ID: ArenaId = "neon_outpost";

export interface ArenaDefinition {
  readonly name: string;
  /** In the client's public/models folder; the server reads its collisions. */
  readonly modelFile: string;
  /** Team 1 starts where z is negative, team 2 where it is positive. */
  readonly spawns: readonly ArenaSpawnConfig[];
}

/** Yaw 0 looks down -Z; here every spawn faces the arena centre. */
export const ARENA_SPAWN_POINTS: readonly ArenaSpawnConfig[] = [
  { id: "SPAWN_A_Cyan_NE", x: 25, y: 0.12, z: -25, yaw: Math.PI * 0.75, pitch: 0 },
  { id: "SPAWN_B_Blue_NW", x: -25, y: 0.12, z: -25, yaw: -Math.PI * 0.75, pitch: 0 },
  { id: "SPAWN_C_Orange_SW", x: -25, y: 0.12, z: 25, yaw: -Math.PI * 0.25, pitch: 0 },
  { id: "SPAWN_D_White_SE", x: 25, y: 0.12, z: 25, yaw: Math.PI * 0.25, pitch: 0 },
] as const;

/**
 * Facing the way out past the screen in front of each corner. Keep in step with
 * tools/blender/freight_depot_layout.json.
 */
const DEPOT_SPAWN_POINTS: readonly ArenaSpawnConfig[] = (
  [
    ["SPAWN_A_Depot", 17.7, -25],
    ["SPAWN_B_Depot", -17.7, 25],
    ["SPAWN_C_Depot", -17.7, -25],
    ["SPAWN_D_Depot", 17.7, 25],
  ] as const
).map(([id, x, z]) => ({ id, x, y: 0.12, z, yaw: Math.atan2(x * 0.45, z * 0.12), pitch: 0 }));

export const ARENAS: Readonly<Record<ArenaId, ArenaDefinition>> = {
  neon_outpost: {
    name: "Neon Outpost",
    modelFile: "neon_outpost.glb",
    spawns: ARENA_SPAWN_POINTS,
  },
  freight_depot: {
    name: "Freight Depot",
    modelFile: "freight_depot.glb",
    spawns: DEPOT_SPAWN_POINTS,
  },
};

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
