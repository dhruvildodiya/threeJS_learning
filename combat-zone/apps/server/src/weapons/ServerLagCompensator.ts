import { COMBAT_CONFIG, type Vector } from "@combat-zone/game-config";
import type { ServerPlayerPhysics } from "../physics/ServerPlayerPhysics.js";

interface Pose {
  readonly tick: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly halfHeight: number;
  readonly axis: Vector;
}

function mixAxes(a: Vector, b: Vector, t: number): Vector {
  if (a === b) {
    return a;
  }
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const z = a.z + (b.z - a.z) * t;
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
}

/**
 * Remembers where every player recently was, so a shot is judged against what
 * the shooter saw on screen rather than where the target has moved to since.
 */
export class ServerLagCompensator {
  private readonly history = new Map<string, Pose[]>();

  record(tick: number, physics: ServerPlayerPhysics): void {
    for (const body of physics.getAllPlayers()) {
      const pos = body.rigidBody.translation();
      let poses = this.history.get(body.sessionId);
      if (!poses) {
        poses = [];
        this.history.set(body.sessionId, poses);
      }
      poses.push({
        tick,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        halfHeight: body.halfHeight,
        axis: body.axis,
      });
      while (
        poses.length > 1 &&
        poses[0].tick < tick - COMBAT_CONFIG.maxRewindTicks - 4
      ) {
        poses.shift();
      }
    }
  }

  /** Drops a player's past, e.g. after a respawn teleport. */
  forget(sessionId: string): void {
    this.history.delete(sessionId);
  }

  clear(): void {
    this.history.clear();
  }

  rewindWhile<T>(
    viewTick: number | null,
    currentTick: number,
    shooterId: string,
    physics: ServerPlayerPhysics,
    action: () => T
  ): T {
    if (viewTick === null || viewTick >= currentTick) {
      return action();
    }
    const tick = Math.max(viewTick, currentTick - COMBAT_CONFIG.maxRewindTicks);
    const restores: (() => void)[] = [];
    for (const body of physics.getAllPlayers()) {
      const past =
        body.sessionId === shooterId ? null : this.sample(body.sessionId, tick);
      if (!past) {
        continue;
      }
      const pos = body.rigidBody.translation();
      const present = {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        halfHeight: body.halfHeight,
        axis: body.axis,
      };
      restores.push(() => physics.setPose(body, present));
      physics.setPose(body, past);
    }
    try {
      return action();
    } finally {
      for (const restore of restores) {
        restore();
      }
      physics.syncColliders();
    }
  }

  private sample(sessionId: string, tick: number): Pose | null {
    const poses = this.history.get(sessionId);
    if (!poses || poses.length === 0) {
      return null;
    }
    if (tick <= poses[0].tick) {
      return poses[0];
    }
    for (let i = 1; i < poses.length; i++) {
      const b = poses[i];
      if (tick > b.tick) {
        continue;
      }
      const a = poses[i - 1];
      const t = (tick - a.tick) / Math.max(1e-6, b.tick - a.tick);
      return {
        tick,
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
        halfHeight: t >= 0.5 ? b.halfHeight : a.halfHeight,
        axis: mixAxes(a.axis, b.axis, t),
      };
    }
    return poses[poses.length - 1];
  }
}
