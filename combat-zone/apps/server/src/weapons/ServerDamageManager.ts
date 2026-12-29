import { WEAPONS } from "@combat-zone/game-config";
import type {
  PlayerDamagedEvent,
  PlayerEliminatedEvent,
  ShotHitResult,
  WeaponIdContract,
} from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export interface DamageProcessingResult {
  readonly damagedEvents: readonly PlayerDamagedEvent[];
  readonly eliminatedEvents: readonly PlayerEliminatedEvent[];
}

export class ServerDamageManager {
  private readonly lastProcessedShotSequence = new Map<string, number>();
  private readonly eliminatedPlayers = new Set<string>();

  processShotHits(
    hits: readonly ShotHitResult[],
    players: Map<string, PlayerState>
  ): DamageProcessingResult {
    const damagedEvents: PlayerDamagedEvent[] = [];
    const eliminatedEvents: PlayerEliminatedEvent[] = [];

    if (hits.length === 0) {
      return { damagedEvents, eliminatedEvents };
    }

    const firstHit = hits[0];
    const attackerId = firstHit.shooterSessionId;
    const shotSequence = firstHit.shotSequence;
    const weaponId: WeaponIdContract = firstHit.weaponId;

    const lastSeq = this.lastProcessedShotSequence.get(attackerId);
    if (lastSeq !== undefined && shotSequence <= lastSeq) {
      return { damagedEvents, eliminatedEvents };
    }
    this.lastProcessedShotSequence.set(attackerId, shotSequence);

    const def = WEAPONS[weaponId];
    if (!def || def.damage <= 0) {
      return { damagedEvents, eliminatedEvents };
    }

    // Aggregate damage per target so multi-pellet weapons apply a single combined update per player
    const damageByTarget = new Map<string, number>();
    const headshotTargets = new Set<string>();
    for (const hit of hits) {
      if (hit.hitType !== "player") {
        continue;
      }
      if (hit.targetSessionId === attackerId) {
        continue;
      }
      if (hit.isHeadshot) {
        headshotTargets.add(hit.targetSessionId);
      }
      damageByTarget.set(
        hit.targetSessionId,
        (damageByTarget.get(hit.targetSessionId) ?? 0) +
          Math.round(def.damage * (hit.isHeadshot ? def.headshotMultiplier : 1))
      );
    }

    for (const [targetId, rawDamage] of damageByTarget) {
      const target = players.get(targetId);
      if (!target || !target.isAlive || target.health <= 0) {
        continue;
      }

      const previousHealth = target.health;
      const nextHealth = Math.max(
        0,
        Math.min(target.maxHealth, previousHealth - rawDamage)
      );
      const appliedDamage = previousHealth - nextHealth;

      if (appliedDamage <= 0) {
        continue;
      }

      target.health = nextHealth;

      damagedEvents.push({
        attackerSessionId: attackerId,
        targetSessionId: targetId,
        weaponId,
        shotSequence,
        appliedDamage,
        remainingHealth: nextHealth,
        ...(headshotTargets.has(targetId) ? { isHeadshot: true } : {}),
      });

      if (nextHealth <= 0) {
        target.health = 0;
        target.isAlive = false;

        if (!this.eliminatedPlayers.has(targetId)) {
          this.eliminatedPlayers.add(targetId);
          eliminatedEvents.push({
            attackerSessionId: attackerId,
            eliminatedSessionId: targetId,
            weaponId,
            shotSequence,
            ...(headshotTargets.has(targetId) ? { isHeadshot: true } : {}),
          });
        }
      }
    }

    return { damagedEvents, eliminatedEvents };
  }

  resetPlayer(sessionId: string): void {
    this.eliminatedPlayers.delete(sessionId);
    this.lastProcessedShotSequence.delete(sessionId);
  }

  removePlayer(sessionId: string): void {
    this.eliminatedPlayers.delete(sessionId);
    this.lastProcessedShotSequence.delete(sessionId);
  }

  clear(): void {
    this.eliminatedPlayers.clear();
    this.lastProcessedShotSequence.clear();
  }
}
