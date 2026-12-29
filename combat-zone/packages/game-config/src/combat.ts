import type { WeaponDefinition } from "./weapons.js";

export const COMBAT_CONFIG = {
  /** Height of the head zone, measured down from the top of the player capsule. */
  headZoneHeight: 0.34,
  spawnProtectionSeconds: 2,
  regenDelaySeconds: 5,
  regenPerSecond: 20,
  /** Furthest back in time the server will rewind targets for a shot. */
  maxRewindTicks: 24,
  reconnectWindowSeconds: 15,
  lobbyReturnSeconds: 30,
  lobbyReturnAloneSeconds: 10,
} as const;

export interface ShooterStance {
  readonly isAiming: boolean;
  readonly isGrounded: boolean;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
}

const AIRBORNE_SPREAD = 0.055;
const WALK_SPREAD = 0.022;
const SPRINT_SPREAD = 0.031;
const CROUCH_WALK_SPREAD = 0.007;

/** Single source of truth for accuracy: the client draws it, the server enforces it. */
export function computeSpreadRadians(
  definition: WeaponDefinition,
  stance: ShooterStance
): number {
  let movement = 0;
  if (!stance.isGrounded) {
    movement = AIRBORNE_SPREAD;
  } else if (stance.isMoving) {
    movement = stance.isCrouching
      ? CROUCH_WALK_SPREAD
      : stance.isSprinting
        ? SPRINT_SPREAD
        : WALK_SPREAD;
  }
  return stance.isAiming
    ? definition.spreadRadians * definition.adsSpreadMultiplier + movement * 0.5
    : definition.spreadRadians + movement;
}

/**
 * Deterministic per-shot random stream (mulberry32). Client and server use the
 * same sequence number, so the tracer a player sees is the bullet that counts.
 */
export function createShotRng(shotSequence: number): () => number {
  let a = (Math.imul(shotSequence + 1, 0x9e3779b1) ^ 0x5f356495) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
