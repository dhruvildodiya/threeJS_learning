import {
  ARENA_SPAWN_POINTS,
  GAME_CONFIG,
  type ArenaSpawnConfig,
} from "@combat-zone/game-config";
import { areTeammates } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

/** Closer than this, metres, a corner counts as taken. */
const OCCUPIED_DISTANCE = 3;

export class ServerRespawnManager {
  private readonly pendingRespawns = new Map<string, number>();

  constructor(
    private spawns: readonly ArenaSpawnConfig[] = ARENA_SPAWN_POINTS
  ) {}

  setSpawns(spawns: readonly ArenaSpawnConfig[]): void {
    this.spawns = spawns;
  }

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

  /** The free corner furthest from every living enemy. */
  selectSpawnPoint(
    players: Map<string, PlayerState>,
    excludeSessionId: string
  ): ArenaSpawnConfig {
    const self = players.get(excludeSessionId);
    const living = [...players].flatMap(([sessionId, player]) =>
      sessionId !== excludeSessionId && player.isAlive ? [player] : []
    );
    const enemies = living.filter((player) => !areTeammates(self, player));
    const nearest = (spawn: ArenaSpawnConfig, others: PlayerState[]): number =>
      Math.min(
        ...others.map((player) =>
          Math.hypot(
            spawn.x - player.positionX,
            spawn.y - player.positionY,
            spawn.z - player.positionZ
          )
        )
      );

    const free = this.spawns.filter(
      (spawn) => nearest(spawn, living) > OCCUPIED_DISTANCE
    );
    const [first, ...rest] = free.length > 0 ? free : this.spawns;
    return rest.reduce(
      (best, spawn) =>
        nearest(spawn, enemies) > nearest(best, enemies) ? spawn : best,
      first
    );
  }

  cancelRespawn(sessionId: string): boolean {
    return this.pendingRespawns.delete(sessionId);
  }

  clear(): void {
    this.pendingRespawns.clear();
  }
}
