import {
  COMBAT_CONFIG,
  depthBelowTop,
  leanCapsule,
  WEAPONS,
  type WeaponId,
} from "@combat-zone/game-config";
import { areTeammates, type ShotHitResult } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";
import type { ServerPhysicsWorld } from "../physics/ServerPhysicsWorld.js";
import {
  SERVER_PLAYER_RADIUS,
  type ServerPlayerBody,
  type ServerPlayerPhysics,
} from "../physics/ServerPlayerPhysics.js";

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
  /** Overrides the weapon's hip-fire spread (aiming, movement). */
  readonly spreadRadians?: number;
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

    const spread = shot.spreadRadians ?? def.spreadRadians;
    const results: ShotHitResult[] = [];
    const isArena = (collider: { handle: number }): boolean =>
      !this.colliderToPlayer.has(collider.handle);
    const shooter = players.get(shot.shooterSessionId);
    const targets = [...this.colliderToPlayer.values()].flatMap((id) => {
      const body = this.playerPhysics.getPlayer(id);
      const player = players.get(id);
      // Bullets pass through teammates, so nobody can block a friend's shot.
      return id !== shot.shooterSessionId &&
        player?.isAlive &&
        !areTeammates(shooter, player) &&
        body
        ? [{ id, body, cast: this.targetCaster(body) }]
        : [];
    });

    for (let pelletIndex = 0; pelletIndex < def.pellets; pelletIndex++) {
      let dx = fx;
      let dy = fy;
      let dz = fz;

      if (spread > 0) {
        const angle = rng() * Math.PI * 2;
        const radius = Math.sqrt(rng()) * spread;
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
      const arenaHit = world.castRayAndGetNormal(
        ray,
        def.maxRange,
        true,
        undefined,
        undefined,
        shooterBody?.collider,
        undefined,
        isArena
      );
      // Players are cast one by one: world queries use a search tree that only
      // refreshes on step(), so they cannot see lag-compensated positions.
      let hit: { timeOfImpact: number; normal: typeof origin } | null = arenaHit;
      let target: (typeof targets)[number] | undefined;
      for (const candidate of targets) {
        const playerHit = candidate.cast(
          ray,
          hit?.timeOfImpact ?? def.maxRange
        );
        if (playerHit) {
          hit = playerHit;
          target = candidate;
        }
      }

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

      if (target) {
        results.push({
          shooterSessionId: shot.shooterSessionId,
          shotSequence: shot.shotSequence,
          weaponId: shot.weaponId,
          pelletIndex,
          hitType: "player",
          targetSessionId: target.id,
          isHeadshot:
            depthBelowTop(
              { x: positionX, y: positionY, z: positionZ },
              target.body.rigidBody.translation(),
              target.body.halfHeight,
              target.body.axis
            ) <= COMBAT_CONFIG.headZoneHeight,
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

  /** The collider always stands upright, so a leaning body is cast apart. */
  private targetCaster({ collider, rigidBody, halfHeight, axis }: ServerPlayerBody) {
    type Ray = Parameters<typeof collider.castRayAndGetNormal>[0];
    if (axis.y === 1) {
      return (ray: Ray, maxDistance: number) =>
        collider.castRayAndGetNormal(ray, maxDistance, true);
    }
    const shape = new this.physicsWorld.rapier.Capsule(
      halfHeight,
      SERVER_PLAYER_RADIUS
    );
    const { position, rotation } = leanCapsule(
      rigidBody.translation(),
      halfHeight,
      axis
    );
    return (ray: Ray, maxDistance: number) =>
      shape.castRayAndGetNormal(ray, position, rotation, maxDistance, true);
  }
}
