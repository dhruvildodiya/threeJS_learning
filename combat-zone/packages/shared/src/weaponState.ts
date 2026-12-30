import { z } from "zod";
import { CAMERA_MAX_PITCH, CAMERA_MIN_PITCH } from "./movementInput.js";

export const WEAPON_SWITCH_MESSAGE = "weapon_switch" as const;
export const WEAPON_RELOAD_MESSAGE = "weapon_reload" as const;
export const WEAPON_FIRE_MESSAGE = "weapon_fire" as const;
export const WEAPON_STATE_SYNC_MESSAGE = "weapon_state_sync" as const;
export const OWNER_WEAPON_STATE_MESSAGE = "weapon_state" as const;
export const WEAPON_SHOT_EVENT_MESSAGE = "weapon_shot" as const;
export const PLAYER_DAMAGED_MESSAGE = "player_damaged" as const;
export const PLAYER_ELIMINATED_MESSAGE = "player_eliminated" as const;
export const PLAYER_RESPAWNED_MESSAGE = "player_respawned" as const;
export const SHOT_HIT_CONFIRMED_MESSAGE = "shot_hit_confirmed" as const;

export const WeaponIdSchema = z.enum([
  "pulse_rifle",
  "plasma_shotgun",
  "rail_sniper",
  "arc_pistol",
  "vortex_smg",
  "heavy_rifle",
]);

export type WeaponIdContract = z.infer<typeof WeaponIdSchema>;

export const WeaponSwitchRequestSchema = z
  .object({
    weaponId: WeaponIdSchema,
  })
  .strict();

export type WeaponSwitchRequest = z.infer<typeof WeaponSwitchRequestSchema>;

export const WeaponReloadRequestSchema = z.object({}).strict();

export type WeaponReloadRequest = z.infer<typeof WeaponReloadRequestSchema>;

export const WeaponFireRequestSchema = z
  .object({
    shotSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    yaw: z.number().finite().min(-Math.PI).max(Math.PI),
    pitch: z.number().finite().min(CAMERA_MIN_PITCH).max(CAMERA_MAX_PITCH),
    isNewTriggerPress: z.boolean(),
    /** Unused; pages opened before aiming moved to movement input still send it. */
    isAiming: z.boolean().optional(),
    /** Server tick the shooter was looking at (remote players are drawn in the past). */
    viewTick: z.number().finite().min(0).optional(),
  })
  .strict();

export type WeaponFireRequest = z.infer<typeof WeaponFireRequestSchema>;

export interface ShotHitBase {
  readonly shooterSessionId: string;
  readonly shotSequence: number;
  readonly weaponId: WeaponIdContract;
  readonly pelletIndex: number;
}

export interface PlayerShotHitResult extends ShotHitBase {
  readonly hitType: "player";
  readonly targetSessionId: string;
  readonly isHeadshot?: boolean;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly normalZ: number;
  readonly distance: number;
}

export interface EnvironmentShotHitResult extends ShotHitBase {
  readonly hitType: "environment";
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly normalZ: number;
  readonly distance: number;
}

export interface MissShotHitResult extends ShotHitBase {
  readonly hitType: "miss";
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly distance: number;
}

export type ShotHitResult =
  | PlayerShotHitResult
  | EnvironmentShotHitResult
  | MissShotHitResult;

export interface WeaponShotEvent {
  readonly shooterSessionId: string;
  readonly weaponId: WeaponIdContract;
  readonly shotSequence: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly hits: readonly ShotHitResult[];
}

export interface PlayerDamagedEvent {
  readonly attackerSessionId: string;
  readonly targetSessionId: string;
  readonly weaponId: WeaponIdContract;
  readonly shotSequence: number;
  readonly appliedDamage: number;
  readonly remainingHealth: number;
  readonly isHeadshot?: boolean;
  readonly sourceX?: number;
  readonly sourceZ?: number;
}

export interface ShotHitConfirmedEvent {
  readonly weaponId: WeaponIdContract;
  readonly shotSequence: number;
  readonly hitCount: number;
  readonly eliminated: boolean;
  readonly damage?: number;
  readonly isHeadshot?: boolean;
  /** Where the first bullet landed on the enemy. */
  readonly hitPoint?: { readonly x: number; readonly y: number; readonly z: number };
}

export interface PlayerEliminatedEvent {
  readonly attackerSessionId: string;
  readonly eliminatedSessionId: string;
  readonly weaponId: WeaponIdContract;
  readonly shotSequence: number;
  readonly respawnDelaySeconds?: number;
  readonly isHeadshot?: boolean;
}

export interface PlayerRespawnedEvent {
  readonly sessionId: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly yaw: number;
  readonly pitch: number;
}

export interface OwnerWeaponEntry {
  readonly weaponId: WeaponIdContract;
  readonly ammoInMagazine: number;
  readonly reserveAmmo: number;
}

export interface OwnerWeaponStateSnapshot {
  readonly equippedWeaponId: WeaponIdContract;
  readonly isReloading: boolean;
  readonly reloadRemainingSeconds: number;
  readonly reloadDurationSeconds: number;
  readonly weapons: readonly OwnerWeaponEntry[];
}
