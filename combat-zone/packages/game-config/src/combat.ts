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
  readonly isGrounded: boolean;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
}

/** Radians each way of moving adds, before the gun's own movement multiplier. */
const AIRBORNE_SPREAD = 0.055;
const WALK_SPREAD = 0.022;
const SPRINT_SPREAD = 0.031;
const CROUCH_WALK_SPREAD = 0.007;
/** Radians per second: a sprint settles in 0.15 s, a landing takes longer. */
const MOVEMENT_RISE = 0.6;
const MOVEMENT_SETTLE = SPRINT_SPREAD / 0.15;
/** Seconds until the sights help fully, about as long as they take to open. */
const AIM_SECONDS = 0.15;
/** Sights halve what moving and long bursts add. */
const AIMED_PENALTY_SCALE = 0.5;
const BURST_RECOVERY_SECONDS = 0.33;
/** Slack after the next shot was due, so holding the trigger never recovers. */
const BURST_GRACE_SECONDS = 0.05;

function getMovementSpread(stance: ShooterStance): number {
  if (!stance.isGrounded) {
    return AIRBORNE_SPREAD;
  }
  if (!stance.isMoving) {
    return 0;
  }
  if (stance.isCrouching) {
    return CROUCH_WALK_SPREAD;
  }
  return stance.isSprinting ? SPRINT_SPREAD : WALK_SPREAD;
}

/**
 * Single source of truth for accuracy: the client draws it, the server enforces
 * it. Both step it once per movement input, so they agree on every bullet.
 */
export class ShotAccuracy {
  private movement = 0;
  private aim = 0;
  /** 0 = fresh, 1 = the gun's full burst spread. */
  private heat = 0;
  private shotsInBurst = 0;
  private recoveryDelay = 0;

  reset(): void {
    this.movement = 0;
    this.aim = 0;
    this.heat = 0;
    this.shotsInBurst = 0;
    this.recoveryDelay = 0;
  }

  step(stance: ShooterStance, isAiming: boolean, deltaSeconds: number): void {
    const target = getMovementSpread(stance);
    this.movement =
      target > this.movement
        ? Math.min(target, this.movement + MOVEMENT_RISE * deltaSeconds)
        : Math.max(target, this.movement - MOVEMENT_SETTLE * deltaSeconds);

    const aimStep = deltaSeconds / AIM_SECONDS;
    this.aim = isAiming
      ? Math.min(1, this.aim + aimStep)
      : Math.max(0, this.aim - aimStep);

    if (this.recoveryDelay > 0) {
      this.recoveryDelay -= deltaSeconds;
    } else if (this.heat > 0) {
      const heat = Math.max(0, this.heat - deltaSeconds / BURST_RECOVERY_SECONDS);
      // The recoil pattern rewinds along with the spread.
      this.shotsInBurst *= heat / this.heat;
      this.heat = heat;
    }
  }

  getSpreadRadians(definition: WeaponDefinition): number {
    const penalty =
      this.movement * definition.moveSpreadMultiplier +
      this.heat * definition.burstSpreadRadians;
    const hip = definition.spreadRadians + penalty;
    const aimed =
      definition.spreadRadians * definition.adsSpreadMultiplier +
      penalty * AIMED_PENALTY_SCALE;
    return hip + (aimed - hip) * this.aim;
  }

  /** Call after the shot itself. Returns its place in the burst, from 0. */
  recordShot(definition: WeaponDefinition): number {
    const index = Math.round(this.shotsInBurst);
    this.shotsInBurst = index + 1;
    this.heat = Math.min(1, this.heat + 1 / definition.shotsToFullSpread);
    this.recoveryDelay = 60 / definition.rpm + BURST_GRACE_SECONDS;
    return index;
  }
}

/** Shots before a burst climbs less and mostly sways. */
const FULL_CLIMB_SHOTS = 6;
const LATE_CLIMB_SCALE = 0.55;

/**
 * Kick of one shot in a burst, in radians; positive yaw is left. The same every
 * time, so players can learn to counter each gun.
 */
export function getRecoilKick(
  definition: WeaponDefinition,
  shotInBurst: number
): { readonly pitch: number; readonly yaw: number } {
  const { recoilPitch, recoilSway } = definition;
  const late = Math.min(1, Math.max(0, (shotInBurst - FULL_CLIMB_SHOTS) / 6));
  return {
    pitch: recoilPitch * (1 - (1 - LATE_CLIMB_SCALE) * late),
    yaw: recoilPitch * (recoilSway[shotInBurst % recoilSway.length] ?? 0),
  };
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
