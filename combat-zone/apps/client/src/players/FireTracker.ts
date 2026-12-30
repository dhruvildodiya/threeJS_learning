import type {
  PlayerDamagedEvent,
  ShotHitResult,
  WeaponShotEvent,
} from "@combat-zone/shared";

export interface ViewPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

/** Where someone fired from; strength runs from 1 down to 0 as it fades. */
export interface FireMark {
  readonly x: number;
  readonly z: number;
  readonly strength: number;
}

export interface IncomingFire extends FireMark {
  /** Zero for bullets that only came close. */
  readonly damage: number;
}

interface Shooter {
  x: number;
  z: number;
  firedAt: number;
  nearAt: number;
  hitAt: number;
  damage: number;
}

export const SHOOTER_VISIBLE_MS = 1800;
export const HIT_MARK_MS = 2000;
export const NEAR_MARK_MS = 900;
/** How close to the head or chest a bullet has to pass to be noticed. */
const NEAR_METRES = 2;
const CHEST_BELOW_EYES = 0.35;
const LONGEST_SHOT = 100;

function fade(ageMs: number, lifeMs: number): number {
  // Stays clear for the first half, then goes away.
  return Math.max(0, Math.min(1, (1 - ageMs / lifeMs) * 2));
}

function passesClose(
  event: WeaponShotEvent,
  hit: ShotHitResult | null,
  target: ViewPose
): boolean {
  const dx = hit ? hit.positionX - event.originX : event.dirX * LONGEST_SHOT;
  const dy = hit ? hit.positionY - event.originY : event.dirY * LONGEST_SHOT;
  const dz = hit ? hit.positionZ - event.originZ : event.dirZ * LONGEST_SHOT;
  const toX = target.x - event.originX;
  const toY = target.y - CHEST_BELOW_EYES - event.originY;
  const toZ = target.z - event.originZ;
  const along =
    (toX * dx + toY * dy + toZ * dz) / (dx * dx + dy * dy + dz * dz || 1);
  if (along <= 0) {
    return false; // Fired away from the player.
  }
  const t = Math.min(1, along);
  return Math.hypot(toX - dx * t, toY - dy * t, toZ - dz * t) <= NEAR_METRES;
}

/** Remembers who fired and from where, for the mini-map and the fire marks. */
export class FireTracker {
  private readonly shooters = new Map<string, Shooter>();

  /** Pass no player while they are dead: nothing is aimed at them then. */
  recordShot(
    event: WeaponShotEvent,
    player: ViewPose | null,
    nowMs: number
  ): void {
    const shooter = this.track(
      event.shooterSessionId,
      event.originX,
      event.originZ
    );
    shooter.firedAt = nowMs;
    const paths = event.hits.length > 0 ? event.hits : [null];
    if (player && paths.some((hit) => passesClose(event, hit, player))) {
      shooter.nearAt = nowMs;
    }
  }

  recordDamage(event: PlayerDamagedEvent, nowMs: number): void {
    if (event.sourceX === undefined || event.sourceZ === undefined) {
      return;
    }
    const shooter = this.track(
      event.attackerSessionId,
      event.sourceX,
      event.sourceZ
    );
    // Rapid hits add up to a stronger mark.
    const isFading = nowMs - shooter.hitAt < HIT_MARK_MS / 2;
    shooter.damage = event.appliedDamage + (isFading ? shooter.damage : 0);
    shooter.hitAt = nowMs;
  }

  getShooters(nowMs: number): FireMark[] {
    return [...this.shooters.values()]
      .map(({ x, z, firedAt }) => ({
        x,
        z,
        strength: fade(nowMs - firedAt, SHOOTER_VISIBLE_MS),
      }))
      .filter((mark) => mark.strength > 0);
  }

  getIncoming(nowMs: number): IncomingFire[] {
    return [...this.shooters.values()]
      .map(({ x, z, nearAt, hitAt, damage }) => {
        const hit = fade(nowMs - hitAt, HIT_MARK_MS);
        return hit > 0
          ? { x, z, strength: hit, damage }
          : { x, z, strength: fade(nowMs - nearAt, NEAR_MARK_MS), damage: 0 };
      })
      .filter((mark) => mark.strength > 0);
  }

  /** After a respawn old fire means nothing, but shooters stay on the map. */
  clearIncoming(): void {
    for (const shooter of this.shooters.values()) {
      shooter.nearAt = shooter.hitAt = -Infinity;
    }
  }

  clear(): void {
    this.shooters.clear();
  }

  private track(sessionId: string, x: number, z: number): Shooter {
    let shooter = this.shooters.get(sessionId);
    if (!shooter) {
      shooter = {
        x,
        z,
        firedAt: -Infinity,
        nearAt: -Infinity,
        hitAt: -Infinity,
        damage: 0,
      };
      this.shooters.set(sessionId, shooter);
    }
    shooter.x = x;
    shooter.z = z;
    return shooter;
  }
}
