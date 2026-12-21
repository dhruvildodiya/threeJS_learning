import { WEAPONS, type WeaponId } from "@combat-zone/game-config";
import type { ShotHitResult } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";
import type { ServerPhysicsWorld } from "../physics/ServerPhysicsWorld.js";
import type { ServerPlayerPhysics } from "../physics/ServerPlayerPhysics.js";

export interface ShotRaySpec {
  readonly shooterSessionId: string;
  readonly weaponId: WeaponId;
  readonly shotSequence: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
}

export class ServerHitDetection {
  private readonly physicsWorld: ServerPhysicsWorld;
  private readonly playerPhysics: ServerPlayerPhysics;
  private readonly colliderToPlayer = new Map<number, string>();

  constructor(
    physicsWorld: ServerPhysicsWorld,
    playerPhysics: ServerPlayerPhysics
  ) {
    this.physicsWorld = physicsWorld;
    this.playerPhysics = playerPhysics;
  }

  registerPlayer(sessionId: string, colliderHandle: number): void {
    this.colliderToPlayer.set(colliderHandle, sessionId);
  }

  unregisterPlayer(colliderHandle: number): void {
    this.colliderToPlayer.delete(colliderHandle);
  }

  clear(): void {
    this.colliderToPlayer.clear();
  }

  resolveShot(
    shot: ShotRaySpec,
    players: Map<string, PlayerState>,
    rng: () => number = Math.random
  ): ShotHitResult[] {
    const def = WEAPONS[shot.weaponId];
    const { rapier, world } = this.physicsWorld;

    world.propagateModifiedBodyPositionsToColliders();

    const shooterBody = this.playerPhysics.getPlayer(shot.shooterSessionId);
    const origin = {
      x: shot.originX,
      y: shot.originY,
      z: shot.originZ,
    };

    // Orthonormal basis perpendicular to the validated firing direction
    const baseLen = Math.hypot(shot.dirX, shot.dirY, shot.dirZ) || 1;
    const fx = shot.dirX / baseLen;
    const fy = shot.dirY / baseLen;
    const fz = shot.dirZ / baseLen;

    // Cross forward with world-up (or X axis when aiming nearly straight up/down)
    const refX = Math.abs(fy) > 0.99 ? 1 : 0;
    const refY = Math.abs(fy) > 0.99 ? 0 : 1;
    const refZ = 0;

    let rx = fy * refZ - fz * refY;
    let ry = fz * refX - fx * refZ;
    let rz = fx * refY - fy * refX;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    const results: ShotHitResult[] = [];
    const filterPredicate = (collider: { handle: number }): boolean => {
      const targetId = this.colliderToPlayer.get(collider.handle);
      if (targetId === undefined) {
        return true;
      }
      if (targetId === shot.shooterSessionId) {
        return false;
      }
      return players.get(targetId)?.isAlive ?? false;
    };

    for (let pelletIndex = 0; pelletIndex < def.pellets; pelletIndex++) {
      let dx = fx;
      let dy = fy;
      let dz = fz;

      if (def.spreadRadians > 0) {
        const angle = rng() * Math.PI * 2;
        const radius = Math.sqrt(rng()) * def.spreadRadians;
        const cosA = Math.cos(angle) * radius;
        const sinA = Math.sin(angle) * radius;
        dx += rx * cosA + ux * sinA;
        dy += ry * cosA + uy * sinA;
        dz += rz * cosA + uz * sinA;
        const dLen = Math.hypot(dx, dy, dz) || 1;
        dx /= dLen;
        dy /= dLen;
        dz /= dLen;
      }

      const ray = new rapier.Ray(origin, { x: dx, y: dy, z: dz });
      const hit = world.castRayAndGetNormal(
        ray,
        def.maxRange,
        true,
        undefined,
        undefined,
        shooterBody?.collider,
        undefined,
        filterPredicate
      );

      if (!hit) {
        results.push({
          shooterSessionId: shot.shooterSessionId,
          shotSequence: shot.shotSequence,
          weaponId: shot.weaponId,
          pelletIndex,
          hitType: "miss",
          positionX: origin.x + dx * def.maxRange,
          positionY: origin.y + dy * def.maxRange,
          positionZ: origin.z + dz * def.maxRange,
          distance: def.maxRange,
        });
        continue;
      }

      const toi = hit.timeOfImpact;
      const positionX = origin.x + dx * toi;
      const positionY = origin.y + dy * toi;
      const positionZ = origin.z + dz * toi;
      const targetId = this.colliderToPlayer.get(hit.collider.handle);

      if (targetId !== undefined) {
        results.push({
          shooterSessionId: shot.shooterSessionId,
          shotSequence: shot.shotSequence,
          weaponId: shot.weaponId,
          pelletIndex,
          hitType: "player",
          targetSessionId: targetId,
          positionX,
          positionY,
          positionZ,
          normalX: hit.normal.x,
          normalY: hit.normal.y,
          normalZ: hit.normal.z,
          distance: toi,
        });
      } else {
        results.push({
          shooterSessionId: shot.shooterSessionId,
          shotSequence: shot.shotSequence,
          weaponId: shot.weaponId,
          pelletIndex,
          hitType: "environment",
          positionX,
          positionY,
          positionZ,
          normalX: hit.normal.x,
          normalY: hit.normal.y,
          normalZ: hit.normal.z,
          distance: toi,
        });
      }
    }

    return results;
  }
}
