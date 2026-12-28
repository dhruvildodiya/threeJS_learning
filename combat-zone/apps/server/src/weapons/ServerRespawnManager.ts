import {
  ARENA_SPAWN_POINTS,
  GAME_CONFIG,
  type ArenaSpawnConfig,
} from "@combat-zone/game-config";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export class ServerRespawnManager {
  private readonly pendingRespawns = new Map<string, number>();

  scheduleRespawn(
    sessionId: string,
    delaySeconds: number = GAME_CONFIG.respawnDelaySeconds
  ): boolean {
    if (this.pendingRespawns.has(sessionId)) {
      return false;
    }
    this.pendingRespawns.set(sessionId, Math.max(0, delaySeconds));
    return true;
  }

  hasPendingRespawn(sessionId: string): boolean {
    return this.pendingRespawns.has(sessionId);
  }

  update(deltaSeconds: number): string[] {
    const clampedDelta = Math.max(0, deltaSeconds);
    const ready: string[] = [];

    for (const [sessionId, remaining] of this.pendingRespawns) {
      const nextRemaining = remaining - clampedDelta;
      if (nextRemaining <= 0) {
        this.pendingRespawns.delete(sessionId);
        ready.push(sessionId);
      } else {
        this.pendingRespawns.set(sessionId, nextRemaining);
      }
    }

    return ready;
  }

  selectSpawnPoint(
    players: Map<string, PlayerState>,
    excludeSessionId: string
  ): ArenaSpawnConfig {
    const livingPlayers: PlayerState[] = [];
    for (const [sessionId, player] of players) {
      if (sessionId !== excludeSessionId && player.isAlive) {
        livingPlayers.push(player);
      }
    }

    if (livingPlayers.length === 0) {
      return ARENA_SPAWN_POINTS[0];
    }

    let bestSpawn = ARENA_SPAWN_POINTS[0];
    let bestMinDistSq = -1;

    for (const spawn of ARENA_SPAWN_POINTS) {
      let minDistSq = Number.POSITIVE_INFINITY;
      for (const player of livingPlayers) {
        const dx = spawn.x - player.positionX;
        const dy = spawn.y - player.positionY;
        const dz = spawn.z - player.positionZ;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < minDistSq) {
          minDistSq = distSq;
        }
      }

      if (minDistSq > bestMinDistSq) {
        bestMinDistSq = minDistSq;
        bestSpawn = spawn;
      }
    }

    return bestSpawn;
  }

  cancelRespawn(sessionId: string): boolean {
    return this.pendingRespawns.delete(sessionId);
  }

  clear(): void {
    this.pendingRespawns.clear();
  }
}
