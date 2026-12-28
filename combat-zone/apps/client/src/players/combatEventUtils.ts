import type {
  PlayerDamagedEvent,
  ShotHitConfirmedEvent,
  WeaponShotEvent,
} from "@combat-zone/shared";

const MAX_TRACKED_KEYS = 256;

export class CombatEventTracker {
  private readonly seenShots = new Set<string>();
  private readonly seenHitConfirms = new Set<number>();
  private readonly seenDamage = new Set<string>();

  shouldProcessShot(
    event: WeaponShotEvent,
    localSessionId: string | null
  ): boolean {
    if (localSessionId !== null && event.shooterSessionId === localSessionId) {
      return false;
    }
    const key = `${event.shooterSessionId}:${event.shotSequence}`;
    if (this.seenShots.has(key)) {
      return false;
    }
    this.recordSetKey(this.seenShots, key);
    return true;
  }

  shouldProcessHitConfirm(event: ShotHitConfirmedEvent): boolean {
    if (event.hitCount <= 0) {
      return false;
    }
    if (this.seenHitConfirms.has(event.shotSequence)) {
      return false;
    }
    if (this.seenHitConfirms.size >= MAX_TRACKED_KEYS) {
      const oldest = this.seenHitConfirms.values().next().value;
      if (oldest !== undefined) {
        this.seenHitConfirms.delete(oldest);
      }
    }
    this.seenHitConfirms.add(event.shotSequence);
    return true;
  }

  shouldProcessDamage(event: PlayerDamagedEvent, isLocalAlive: boolean): boolean {
    if (!isLocalAlive || event.appliedDamage <= 0) {
      return false;
    }
    const key = `${event.attackerSessionId}:${event.shotSequence}`;
    if (this.seenDamage.has(key)) {
      return false;
    }
    this.recordSetKey(this.seenDamage, key);
    return true;
  }

  reset(): void {
    this.seenShots.clear();
    this.seenHitConfirms.clear();
    this.seenDamage.clear();
  }

  private recordSetKey(set: Set<string>, key: string): void {
    if (set.size >= MAX_TRACKED_KEYS) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }
    set.add(key);
  }
}

/**
 * Returns screen-space indicator rotation in degrees (0 = top / directly ahead,
 * positive = clockwise / right, negative = counter-clockwise / left, ±180 = behind).
 */
export function computeDamageIndicatorAngle(
  sourceX: number,
  sourceZ: number,
  localX: number,
  localZ: number,
  localYaw: number
): number {
  const dx = sourceX - localX;
  const dz = sourceZ - localZ;
  if (Math.abs(dx) < 0.001 && Math.abs(dz) < 0.001) {
    return 0;
  }
  const fwdX = -Math.sin(localYaw);
  const fwdZ = -Math.cos(localYaw);
  const rightX = Math.cos(localYaw);
  const rightZ = -Math.sin(localYaw);

  const forwardDot = dx * fwdX + dz * fwdZ;
  const rightDot = dx * rightX + dz * rightZ;
  return (Math.atan2(rightDot, forwardDot) * 180) / Math.PI;
}
