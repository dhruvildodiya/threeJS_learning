import { COMBAT_CONFIG } from "@combat-zone/game-config";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

/** Out-of-combat health regeneration and brief spawn protection. */
export class ServerVitals {
  private readonly secondsSinceDamage = new Map<string, number>();
  private readonly regenCarry = new Map<string, number>();
  private readonly protection = new Map<string, number>();

  onDamaged(sessionId: string): void {
    this.secondsSinceDamage.set(sessionId, 0);
    this.regenCarry.delete(sessionId);
  }

  protect(player: PlayerState): void {
    this.protection.set(player.sessionId, COMBAT_CONFIG.spawnProtectionSeconds);
    player.isSpawnProtected = true;
  }

  /** Protection ends the moment a player attacks. */
  endProtection(player: PlayerState): void {
    if (this.protection.delete(player.sessionId)) {
      player.isSpawnProtected = false;
    }
  }

  isProtected(sessionId: string): boolean {
    return this.protection.has(sessionId);
  }

  update(deltaSeconds: number, players: Map<string, PlayerState>): void {
    for (const [sessionId, player] of players.entries()) {
      const remaining = this.protection.get(sessionId);
      if (remaining !== undefined) {
        if (remaining <= deltaSeconds) {
          this.endProtection(player);
        } else {
          this.protection.set(sessionId, remaining - deltaSeconds);
        }
      }

      if (!player.isAlive || player.health >= player.maxHealth) {
        continue;
      }
      const since =
        (this.secondsSinceDamage.get(sessionId) ?? 0) + deltaSeconds;
      this.secondsSinceDamage.set(sessionId, since);
      if (since < COMBAT_CONFIG.regenDelaySeconds) {
        continue;
      }
      const carry =
        (this.regenCarry.get(sessionId) ?? 0) +
        COMBAT_CONFIG.regenPerSecond * deltaSeconds;
      const whole = Math.floor(carry);
      this.regenCarry.set(sessionId, carry - whole);
      if (whole > 0) {
        player.health = Math.min(player.maxHealth, player.health + whole);
      }
    }
  }

  removePlayer(sessionId: string): void {
    this.secondsSinceDamage.delete(sessionId);
    this.regenCarry.delete(sessionId);
    this.protection.delete(sessionId);
  }

  clear(players?: Map<string, PlayerState>): void {
    this.secondsSinceDamage.clear();
    this.regenCarry.clear();
    this.protection.clear();
    if (players) {
      for (const player of players.values()) {
        player.isSpawnProtected = false;
      }
    }
  }
}
