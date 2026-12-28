import type { PlayerEliminatedEvent } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export const POINTS_PER_ELIMINATION = 1;

export class ServerScoreManager {
  private readonly eliminatedWhileDead = new Set<string>();

  initializePlayer(player: PlayerState): void {
    player.kills = 0;
    player.deaths = 0;
    player.score = 0;
    this.eliminatedWhileDead.delete(player.sessionId);
  }

  /**
   * Awards +1 kill and +1 score to the attacker (unless self-elimination)
   * and +1 death to the eliminated player.
   * Returns true when scoring was applied, or false if rejected as duplicate.
   */
  recordElimination(
    event: PlayerEliminatedEvent,
    players: Map<string, PlayerState>
  ): boolean {
    const { attackerSessionId, eliminatedSessionId } = event;
    if (this.eliminatedWhileDead.has(eliminatedSessionId)) {
      return false;
    }

    const victim = players.get(eliminatedSessionId);
    if (!victim) {
      return false;
    }

    this.eliminatedWhileDead.add(eliminatedSessionId);
    victim.deaths += 1;

    if (attackerSessionId !== eliminatedSessionId) {
      const attacker = players.get(attackerSessionId);
      if (attacker) {
        attacker.kills += 1;
        attacker.score += POINTS_PER_ELIMINATION;
      }
    }

    return true;
  }

  markRespawned(sessionId: string): void {
    this.eliminatedWhileDead.delete(sessionId);
  }

  removePlayer(sessionId: string): void {
    this.eliminatedWhileDead.delete(sessionId);
  }

  clear(): void {
    this.eliminatedWhileDead.clear();
  }
}
