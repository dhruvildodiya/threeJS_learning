import type RAPIER from "@dimforge/rapier3d-compat";
import {
  CROUCH_EYE_HEIGHT,
  getPeekAxis,
  GROUND_PROBE,
  limitPeek,
  MOVEMENT_CONFIG,
  PEEK_CLEARANCE,
  STAND_EYE_HEIGHT,
  type ArenaSpawnConfig,
  type Vector,
} from "@combat-zone/game-config";
import type { ServerPhysicsWorld } from "./ServerPhysicsWorld.js";

export const SERVER_PLAYER_RADIUS = MOVEMENT_CONFIG.capsuleRadius;
export const SERVER_PLAYER_STAND_HALF_HEIGHT = MOVEMENT_CONFIG.standHalfHeight;
export const SERVER_PLAYER_CROUCH_HALF_HEIGHT =
  MOVEMENT_CONFIG.crouchHalfHeight;

const UPRIGHT: Vector = { x: 0, y: 1, z: 0 };

export interface ServerPlayerBody {
  readonly sessionId: string;
  readonly rigidBody: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly characterController: RAPIER.KinematicCharacterController;
  halfHeight: number;
  isCrouching: boolean;
  /** Which way the body points up; only bullets notice a leaning one. */
  axis: Vector;
}

export function getEyeHeight(isCrouching: boolean): number {
  return isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
}

export class ServerPlayerPhysics {
  private readonly physicsWorld: ServerPhysicsWorld;
  private readonly players = new Map<string, ServerPlayerBody>();
  private isDisposed = false;

  constructor(physicsWorld: ServerPhysicsWorld) {
    this.physicsWorld = physicsWorld;
  }

  createPlayer(sessionId: string, spawn: ArenaSpawnConfig): ServerPlayerBody {
    const existing = this.players.get(sessionId);
    if (existing) {
      return existing;
    }

    const { rapier, world } = this.physicsWorld;
    const halfHeight = SERVER_PLAYER_STAND_HALF_HEIGHT;
    const centerY = spawn.y + halfHeight + SERVER_PLAYER_RADIUS + 0.05;

    const bodyDesc = rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawn.x,
      centerY,
      spawn.z
    );
    const rigidBody = world.createRigidBody(bodyDesc);

    const colliderDesc = rapier.ColliderDesc.capsule(
      halfHeight,
      SERVER_PLAYER_RADIUS
    );
    const collider = world.createCollider(colliderDesc, rigidBody);

    const characterController = world.createCharacterController(0.02);
    characterController.setUp({ x: 0, y: 1, z: 0 });
    characterController.setMaxSlopeClimbAngle((45 * Math.PI) / 180);
    characterController.setMinSlopeSlideAngle((30 * Math.PI) / 180);
    characterController.enableAutostep(0.45, 0.2, true);
    characterController.enableSnapToGround(0.35);

    const body: ServerPlayerBody = {
      sessionId,
      rigidBody,
      collider,
      characterController,
      halfHeight,
      isCrouching: false,
      axis: UPRIGHT,
    };
    this.players.set(sessionId, body);
    return body;
  }

  getPlayer(sessionId: string): ServerPlayerBody | undefined {
    return this.players.get(sessionId);
  }

  getAllPlayers(): IterableIterator<ServerPlayerBody> {
    return this.players.values();
  }

  getPlayerCount(): number {
    return this.players.size;
  }

  updateCrouch(body: ServerPlayerBody, wantsCrouch: boolean): void {
    if (wantsCrouch && !body.isCrouching) {
      body.isCrouching = true;
      this.setCapsuleHalfHeight(body, SERVER_PLAYER_CROUCH_HALF_HEIGHT);
      return;
    }

    if (!wantsCrouch && body.isCrouching && this.canStandUp(body)) {
      body.isCrouching = false;
      this.setCapsuleHalfHeight(body, SERVER_PLAYER_STAND_HALF_HEIGHT);
    }
  }

  /** After a move: on real ground, not just against a wall. */
  isOnGround(body: ServerPlayerBody): boolean {
    if (!body.characterController.computedGrounded()) {
      return false;
    }
    const { rapier, world } = this.physicsWorld;
    const { x, y, z } = body.rigidBody.translation();
    const hit = world.castShape(
      { x, y: y - body.halfHeight, z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: -1, z: 0 },
      new rapier.Ball(GROUND_PROBE.radius),
      0,
      GROUND_PROBE.reach,
      true,
      rapier.QueryFilterFlags.EXCLUDE_KINEMATIC
    );
    return hit !== null;
  }

  /** Leans a body as far as the walls allow, and returns how far that is. */
  updatePeek(body: ServerPlayerBody, wanted: number, yaw: number): number {
    if (wanted === 0) {
      body.axis = UPRIGHT;
      return 0;
    }
    const { rapier, world } = this.physicsWorld;
    const feet = this.getFeetPosition(body);
    const eyeHeight = getEyeHeight(body.isCrouching);
    const amount = limitPeek(wanted, eyeHeight, yaw, (offset) => {
      const hit = world.castShape(
        { x: feet.x, y: feet.y + eyeHeight, z: feet.z },
        { x: 0, y: 0, z: 0, w: 1 },
        offset,
        new rapier.Ball(PEEK_CLEARANCE),
        0,
        1,
        true,
        rapier.QueryFilterFlags.EXCLUDE_KINEMATIC
      );
      return hit && hit.time_of_impact;
    });
    body.axis = getPeekAxis(amount, eyeHeight, yaw);
    return amount;
  }

  getFeetPosition(body: ServerPlayerBody): { x: number; y: number; z: number } {
    const pos = body.rigidBody.translation();
    return {
      x: pos.x,
      y: pos.y - body.halfHeight - SERVER_PLAYER_RADIUS,
      z: pos.z,
    };
  }

  respawnPlayer(
    sessionId: string,
    spawn: ArenaSpawnConfig
  ): { x: number; y: number; z: number } | null {
    const body = this.players.get(sessionId);
    if (!body) {
      return null;
    }

    body.isCrouching = false;
    body.axis = UPRIGHT;
    this.setCapsuleHalfHeight(body, SERVER_PLAYER_STAND_HALF_HEIGHT);
    const centerY =
      spawn.y + SERVER_PLAYER_STAND_HALF_HEIGHT + SERVER_PLAYER_RADIUS + 0.05;
    const center = { x: spawn.x, y: centerY, z: spawn.z };
    body.rigidBody.setTranslation(center, true);
    body.rigidBody.setNextKinematicTranslation(center);
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();

    return this.getFeetPosition(body);
  }

  removePlayer(sessionId: string): boolean {
    const body = this.players.get(sessionId);
    if (!body) {
      return false;
    }
    const { world } = this.physicsWorld;
    world.removeCharacterController(body.characterController);
    world.removeRigidBody(body.rigidBody);
    this.players.delete(sessionId);
    return true;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    for (const sessionId of Array.from(this.players.keys())) {
      this.removePlayer(sessionId);
    }
  }

  /** Temporarily places a body for lag compensation; pair with a restoring call. */
  setPose(
    body: ServerPlayerBody,
    pose: {
      x: number;
      y: number;
      z: number;
      halfHeight: number;
      axis: Vector;
    }
  ): void {
    body.axis = pose.axis;
    if (body.halfHeight !== pose.halfHeight) {
      body.collider.setHalfHeight(pose.halfHeight);
      body.halfHeight = pose.halfHeight;
    }
    body.rigidBody.setTranslation({ x: pose.x, y: pose.y, z: pose.z }, true);
  }

  syncColliders(): void {
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();
  }

  private canStandUp(body: ServerPlayerBody): boolean {
    const { rapier, world } = this.physicsWorld;
    const pos = body.rigidBody.translation();
    const heightDelta =
      (SERVER_PLAYER_STAND_HALF_HEIGHT - SERVER_PLAYER_CROUCH_HALF_HEIGHT) * 2;
    const checkShape = new rapier.Capsule(
      SERVER_PLAYER_CROUCH_HALF_HEIGHT,
      SERVER_PLAYER_RADIUS * 0.95
    );

    const hit = world.castShape(
      pos,
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: 1, z: 0 },
      checkShape,
      0.01,
      heightDelta,
      true,
      rapier.QueryFilterFlags.EXCLUDE_KINEMATIC,
      undefined,
      body.collider
    );

    return hit === null;
  }

  private setCapsuleHalfHeight(
    body: ServerPlayerBody,
    targetHalfHeight: number
  ): void {
    if (body.halfHeight === targetHalfHeight) {
      return;
    }
    const deltaHalf = targetHalfHeight - body.halfHeight;
    const pos = body.rigidBody.translation();
    body.collider.setHalfHeight(targetHalfHeight);
    body.rigidBody.setTranslation(
      { x: pos.x, y: pos.y + deltaHalf, z: pos.z },
      true
    );
    // Moving starts from the collider: left behind, it would drop the player.
    this.syncColliders();
    body.halfHeight = targetHalfHeight;
  }
}
