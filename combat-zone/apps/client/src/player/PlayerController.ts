import {
  CROUCH_EYE_HEIGHT,
  getPeekAxis,
  GROUND_PROBE,
  leanCapsule,
  limitPeek,
  MOVEMENT_CONFIG,
  PEEK_CLEARANCE,
  STAND_EYE_HEIGHT,
  stepPeek,
  type ShooterStance,
  type Vector,
} from "@combat-zone/game-config";
import type { MovementInput } from "@combat-zone/shared";
import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { PHYSICS_GRAVITY_Y, type PhysicsWorld } from "../physics/PhysicsWorld";
import type { FirstPersonCamera } from "./FirstPersonCamera";
import type { MovementInputState } from "./InputManager";

export const PLAYER_WALK_SPEED = MOVEMENT_CONFIG.walkSpeed;
export const PLAYER_SPRINT_SPEED = MOVEMENT_CONFIG.sprintSpeed;
export const PLAYER_CROUCH_SPEED = MOVEMENT_CONFIG.crouchSpeed;
export const PLAYER_JUMP_VELOCITY = MOVEMENT_CONFIG.jumpImpulse;

const CAPSULE_RADIUS = MOVEMENT_CONFIG.capsuleRadius;
const STAND_HALF_HEIGHT = MOVEMENT_CONFIG.standHalfHeight;
const CROUCH_HALF_HEIGHT = MOVEMENT_CONFIG.crouchHalfHeight;
const MAX_FALL_SPEED = -30.0;
const GROUND_STICK_VELOCITY = -0.5;
const VISUAL_CORRECTION_SMOOTH_SPEED = 22.0;
const MAX_VISUAL_CORRECTION_OFFSET = 1.5;

export interface PlayerTelemetry {
  grounded: boolean;
  crouching: boolean;
  sprinting: boolean;
  speed: number;
  position: { x: number; y: number; z: number };
}

export interface PlayerSimulationState {
  readonly feetX: number;
  readonly feetY: number;
  readonly feetZ: number;
  readonly verticalVelocity: number;
  readonly horizontalSpeed: number;
  readonly isCrouching: boolean;
  readonly isGrounded: boolean;
  readonly isSprinting: boolean;
  readonly wasJumpPressed: boolean;
  readonly halfHeight: number;
}

export interface AuthoritativeSimulationState {
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly velocityY: number;
  readonly isCrouching: boolean;
  readonly isGrounded: boolean;
  readonly wasJumpPressed: boolean;
}

export interface AuthoritativeSpawnState extends AuthoritativeSimulationState {
  readonly yaw: number;
  readonly pitch: number;
}

interface StepParams {
  readonly forward: number;
  readonly strafe: number;
  readonly yaw: number;
  readonly sprint: boolean;
  readonly crouch: boolean;
  readonly jump: boolean;
}

export interface LeaningBody {
  /** Of the upright body. */
  readonly centre: Vector;
  readonly halfHeight: number;
  readonly axis: Vector;
  castRay(
    origin: Vector,
    direction: Vector,
    maxDistance: number
  ): { readonly timeOfImpact: number; readonly normal: Vector } | null;
}

/** What a player needs from their camera; bots have none and bring a stand-in. */
export type PlayerView = Pick<
  FirstPersonCamera,
  | "getOrientation"
  | "setOrientation"
  | "setOrientationFromQuaternion"
  | "updatePosition"
>;

export class PlayerController {
  private readonly physicsWorld: PhysicsWorld;
  private readonly fpsCamera: PlayerView;
  private readonly rigidBody: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly characterController: RAPIER.KinematicCharacterController;

  private currentHalfHeight = STAND_HALF_HEIGHT;
  private currentEyeHeight = STAND_EYE_HEIGHT;
  private isCrouching = false;
  private isGrounded = false;
  private verticalVelocity = 0;
  private horizontalSpeed = 0;
  private isSprinting = false;
  private wasJumpPressed = false;
  /** Before the walls have their say. */
  private peek = 0;
  /** What came of it: -1 fully left, 1 fully right. */
  private allowedPeek = 0;
  private isDisposed = false;

  private readonly feetPosition = new THREE.Vector3();
  private readonly visualCorrectionOffset = new THREE.Vector3();
  private readonly smoothedFeetPosition = new THREE.Vector3();

  constructor(physicsWorld: PhysicsWorld, fpsCamera: PlayerView) {
    this.physicsWorld = physicsWorld;
    this.fpsCamera = fpsCamera;

    const { rapier, world } = physicsWorld;

    const bodyDesc = rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(
      0,
      STAND_HALF_HEIGHT + CAPSULE_RADIUS + 0.5,
      0
    );
    this.rigidBody = world.createRigidBody(bodyDesc);

    const colliderDesc = rapier.ColliderDesc.capsule(
      STAND_HALF_HEIGHT,
      CAPSULE_RADIUS
    );
    this.collider = world.createCollider(colliderDesc, this.rigidBody);

    this.characterController = world.createCharacterController(0.02);
    this.characterController.setUp({ x: 0, y: 1, z: 0 });
    this.characterController.setMaxSlopeClimbAngle((45 * Math.PI) / 180);
    this.characterController.setMinSlopeSlideAngle((30 * Math.PI) / 180);
    this.characterController.enableAutostep(0.45, 0.2, true);
    this.characterController.enableSnapToGround(0.35);
    this.characterController.setApplyImpulsesToDynamicBodies(true);
  }

  spawnAt(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    if (this.isDisposed) {
      return;
    }

    this.setCapsuleHalfHeight(STAND_HALF_HEIGHT);
    this.isCrouching = false;
    this.currentEyeHeight = STAND_EYE_HEIGHT;
    this.verticalVelocity = 0;
    this.isGrounded = false;
    this.horizontalSpeed = 0;
    this.isSprinting = false;
    this.wasJumpPressed = false;
    this.peek = 0;
    this.visualCorrectionOffset.set(0, 0, 0);

    const centerY =
      position.y + this.currentHalfHeight + CAPSULE_RADIUS + 0.05;
    this.rigidBody.setTranslation(
      { x: position.x, y: centerY, z: position.z },
      true
    );
    this.rigidBody.setNextKinematicTranslation({
      x: position.x,
      y: centerY,
      z: position.z,
    });
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();

    this.fpsCamera.setOrientationFromQuaternion(quaternion);
    this.syncCamera();
  }

  fixedUpdate(fixedDt: number, input: MovementInputState): void {
    if (this.isDisposed) {
      return;
    }

    const targetEyeHeight = this.isCrouching
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    this.currentEyeHeight +=
      (targetEyeHeight - this.currentEyeHeight) * Math.min(1, fixedDt * 14);
    this.peek = stepPeek(this.peek, input.peek, fixedDt);

    const { yaw } = this.fpsCamera.getOrientation();
    this.stepSimulation(
      fixedDt,
      {
        forward: input.forward,
        strafe: input.strafe,
        yaw,
        sprint: input.sprint,
        crouch: input.crouch,
        jump: input.jump,
      },
      false
    );
  }

  replayStep(fixedDt: number, input: MovementInput): void {
    if (this.isDisposed) {
      return;
    }
    this.stepSimulation(
      fixedDt,
      {
        forward: input.forward,
        strafe: input.right,
        yaw: input.yaw,
        sprint: input.isSprinting,
        crouch: input.isCrouching,
        jump: input.jump,
      },
      true
    );
  }

  getSimulationState(): PlayerSimulationState {
    const feet = this.getFeetPosition();
    return {
      feetX: feet.x,
      feetY: feet.y,
      feetZ: feet.z,
      verticalVelocity: this.verticalVelocity,
      horizontalSpeed: this.horizontalSpeed,
      isCrouching: this.isCrouching,
      isGrounded: this.isGrounded,
      isSprinting: this.isSprinting,
      wasJumpPressed: this.wasJumpPressed,
      halfHeight: this.currentHalfHeight,
    };
  }

  restoreSimulationState(state: PlayerSimulationState): void {
    if (this.isDisposed) {
      return;
    }
    this.setCapsuleHalfHeight(state.halfHeight);
    const centerY = state.feetY + this.currentHalfHeight + CAPSULE_RADIUS;
    const center = { x: state.feetX, y: centerY, z: state.feetZ };
    this.rigidBody.setTranslation(center, true);
    this.rigidBody.setNextKinematicTranslation(center);
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();

    this.verticalVelocity = state.verticalVelocity;
    this.horizontalSpeed = state.horizontalSpeed;
    this.isCrouching = state.isCrouching;
    this.isGrounded = state.isGrounded;
    this.isSprinting = state.isSprinting;
    this.wasJumpPressed = state.wasJumpPressed;
  }

  setAuthoritativeState(state: AuthoritativeSimulationState): void {
    if (this.isDisposed) {
      return;
    }
    const targetHalfHeight = state.isCrouching
      ? CROUCH_HALF_HEIGHT
      : STAND_HALF_HEIGHT;
    this.setCapsuleHalfHeight(targetHalfHeight);

    const centerY =
      state.positionY + this.currentHalfHeight + CAPSULE_RADIUS;
    const center = {
      x: state.positionX,
      y: centerY,
      z: state.positionZ,
    };
    this.rigidBody.setTranslation(center, true);
    this.rigidBody.setNextKinematicTranslation(center);
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();

    this.isCrouching = state.isCrouching;
    this.isGrounded = state.isGrounded;
    this.verticalVelocity =
      state.isGrounded && Math.abs(state.velocityY) < 0.02
        ? GROUND_STICK_VELOCITY
        : state.velocityY;
    this.wasJumpPressed = state.wasJumpPressed;
    this.horizontalSpeed = 0;
    this.isSprinting = false;
  }

  snapToServerSpawn(state: AuthoritativeSpawnState): void {
    if (this.isDisposed) {
      return;
    }
    this.clearVisualCorrection();
    this.setAuthoritativeState(state);
    this.currentEyeHeight = state.isCrouching
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    this.peek = 0;
    this.fpsCamera.setOrientation(state.yaw, state.pitch);
    this.syncCamera();
  }

  addVisualCorrectionDelta(dx: number, dy: number, dz: number): void {
    this.visualCorrectionOffset.x += dx;
    this.visualCorrectionOffset.y += dy;
    this.visualCorrectionOffset.z += dz;
    if (this.visualCorrectionOffset.length() > MAX_VISUAL_CORRECTION_OFFSET) {
      this.visualCorrectionOffset.setLength(MAX_VISUAL_CORRECTION_OFFSET);
    }
  }

  applyVisualSmoothing(deltaSeconds: number): void {
    if (this.visualCorrectionOffset.lengthSq() === 0) {
      return;
    }
    const clampedDt = Math.max(0, deltaSeconds);
    const decay = Math.exp(-VISUAL_CORRECTION_SMOOTH_SPEED * clampedDt);
    this.visualCorrectionOffset.multiplyScalar(decay);
    if (this.visualCorrectionOffset.lengthSq() < 0.0005 * 0.0005) {
      this.visualCorrectionOffset.set(0, 0, 0);
    }
  }

  clearVisualCorrection(): void {
    this.visualCorrectionOffset.set(0, 0, 0);
  }

  getFeetPosition(): { x: number; y: number; z: number } {
    const pos = this.rigidBody.translation();
    return {
      x: pos.x,
      y: pos.y - this.currentHalfHeight - CAPSULE_RADIUS,
      z: pos.z,
    };
  }

  syncCamera(): void {
    if (this.isDisposed) {
      return;
    }
    const pos = this.rigidBody.translation();
    this.feetPosition.set(
      pos.x,
      pos.y - this.currentHalfHeight - CAPSULE_RADIUS,
      pos.z
    );
    this.smoothedFeetPosition
      .copy(this.feetPosition)
      .add(this.visualCorrectionOffset);
    this.allowedPeek = this.limitPeek();
    this.fpsCamera.updatePosition(
      this.smoothedFeetPosition,
      this.currentEyeHeight,
      this.allowedPeek
    );
  }

  /** The server stops a lean at the same walls. */
  private limitPeek(): number {
    const { rapier, world } = this.physicsWorld;
    const { x, y, z } = this.feetPosition;
    const { yaw } = this.fpsCamera.getOrientation();
    return limitPeek(this.peek, this.currentEyeHeight, yaw, (offset) => {
      const hit = world.castShape(
        { x, y: y + this.currentEyeHeight, z },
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
  }

  getPeek(): number {
    return this.allowedPeek;
  }

  /** The body as bullets see it while it leans, or null if it stands upright. */
  getLeaningBody(): LeaningBody | null {
    if (this.allowedPeek === 0) {
      return null;
    }
    const centre = this.rigidBody.translation();
    const halfHeight = this.currentHalfHeight;
    const axis = getPeekAxis(
      this.allowedPeek,
      this.currentEyeHeight,
      this.fpsCamera.getOrientation().yaw
    );
    const shape = new this.physicsWorld.rapier.Capsule(
      halfHeight,
      CAPSULE_RADIUS
    );
    const { position, rotation } = leanCapsule(centre, halfHeight, axis);
    return {
      centre,
      halfHeight,
      axis,
      castRay: (origin, direction, maxDistance) =>
        shape.castRayAndGetNormal(
          new this.physicsWorld.rapier.Ray(origin, direction),
          position,
          rotation,
          maxDistance,
          true
        ),
    };
  }

  getCollider(): RAPIER.Collider {
    return this.collider;
  }

  /** Top of the head. */
  getTop(): number {
    return (
      this.rigidBody.translation().y + this.currentHalfHeight + CAPSULE_RADIUS
    );
  }

  getIsCrouching(): boolean {
    return this.isCrouching;
  }

  getStance(): ShooterStance {
    return {
      isGrounded: this.isGrounded,
      isMoving: this.horizontalSpeed > 0.1,
      isSprinting: this.isSprinting,
      isCrouching: this.isCrouching,
    };
  }

  getTelemetry(): PlayerTelemetry {
    const pos = this.rigidBody.translation();
    const feetX = pos.x;
    const feetY = pos.y - this.currentHalfHeight - CAPSULE_RADIUS;
    const feetZ = pos.z;
    return {
      grounded: this.isGrounded,
      crouching: this.isCrouching,
      sprinting: this.isSprinting,
      speed: this.horizontalSpeed,
      position: {
        x: Number(feetX.toFixed(2)),
        y: Number(feetY.toFixed(2)),
        z: Number(feetZ.toFixed(2)),
      },
    };
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    const { world } = this.physicsWorld;
    world.removeCharacterController(this.characterController);
    world.removeRigidBody(this.rigidBody);
  }

  private stepSimulation(
    fixedDt: number,
    params: StepParams,
    immediateAdvance: boolean
  ): void {
    this.updateCrouchState(params.crouch);

    const fwdX = -Math.sin(params.yaw);
    const fwdZ = -Math.cos(params.yaw);
    const rightX = Math.cos(params.yaw);
    const rightZ = -Math.sin(params.yaw);

    let moveX = fwdX * params.forward + rightX * params.strafe;
    let moveZ = fwdZ * params.forward + rightZ * params.strafe;
    const lenSq = moveX * moveX + moveZ * moveZ;
    const hasHorizontalInput = lenSq > 0.0001;

    if (hasHorizontalInput) {
      const len = Math.sqrt(lenSq);
      moveX /= len;
      moveZ /= len;
    } else {
      moveX = 0;
      moveZ = 0;
    }

    this.isSprinting = !this.isCrouching && params.sprint && params.forward > 0;
    const moveSpeed = this.isCrouching
      ? PLAYER_CROUCH_SPEED
      : this.isSprinting
        ? PLAYER_SPRINT_SPEED
        : PLAYER_WALK_SPEED;

    this.horizontalSpeed = hasHorizontalInput ? moveSpeed : 0;

    const jumpPressedNow = params.jump && !this.wasJumpPressed;
    this.wasJumpPressed = params.jump;

    if (this.isGrounded && jumpPressedNow) {
      this.verticalVelocity = PLAYER_JUMP_VELOCITY;
      this.isGrounded = false;
    } else if (this.isGrounded && this.verticalVelocity < 0) {
      this.verticalVelocity = GROUND_STICK_VELOCITY;
    }

    this.verticalVelocity = Math.max(
      MAX_FALL_SPEED,
      this.verticalVelocity + PHYSICS_GRAVITY_Y * fixedDt
    );

    const desiredTranslation = {
      x: moveX * moveSpeed * fixedDt,
      y: this.verticalVelocity * fixedDt,
      z: moveZ * moveSpeed * fixedDt,
    };

    this.characterController.computeColliderMovement(
      this.collider,
      desiredTranslation
    );

    const corrected = this.characterController.computedMovement();
    const currentPos = this.rigidBody.translation();
    const nextPos = {
      x: currentPos.x + corrected.x,
      y: currentPos.y + corrected.y,
      z: currentPos.z + corrected.z,
    };

    if (immediateAdvance) {
      this.rigidBody.setTranslation(nextPos, true);
      this.rigidBody.setNextKinematicTranslation(nextPos);
      this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();
    } else {
      this.rigidBody.setNextKinematicTranslation(nextPos);
    }

    this.isGrounded =
      this.characterController.computedGrounded() && this.hasGroundBelow(nextPos);
  }

  /** The same rule as the server's isOnGround: a wall does not count. */
  private hasGroundBelow({ x, y, z }: Vector): boolean {
    const { rapier, world } = this.physicsWorld;
    const hit = world.castShape(
      { x, y: y - this.currentHalfHeight, z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: -1, z: 0 },
      new rapier.Ball(GROUND_PROBE.radius),
      0,
      GROUND_PROBE.reach,
      true,
      undefined,
      undefined,
      this.collider
    );
    return hit !== null;
  }

  private updateCrouchState(wantsCrouch: boolean): void {
    if (wantsCrouch && !this.isCrouching) {
      this.isCrouching = true;
      this.setCapsuleHalfHeight(CROUCH_HALF_HEIGHT);
      return;
    }

    if (!wantsCrouch && this.isCrouching && this.canStandUp()) {
      this.isCrouching = false;
      this.setCapsuleHalfHeight(STAND_HALF_HEIGHT);
    }
  }

  private canStandUp(): boolean {
    const { rapier, world } = this.physicsWorld;
    const pos = this.rigidBody.translation();
    const heightDelta = (STAND_HALF_HEIGHT - CROUCH_HALF_HEIGHT) * 2;
    const standCheckShape = new rapier.Capsule(
      CROUCH_HALF_HEIGHT,
      CAPSULE_RADIUS * 0.95
    );

    const hit = world.castShape(
      pos,
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: 1, z: 0 },
      standCheckShape,
      0.01,
      heightDelta,
      true,
      undefined,
      undefined,
      this.collider
    );

    return hit === null;
  }

  private setCapsuleHalfHeight(targetHalfHeight: number): void {
    if (this.currentHalfHeight === targetHalfHeight) {
      return;
    }
    const deltaHalf = targetHalfHeight - this.currentHalfHeight;
    const pos = this.rigidBody.translation();
    this.collider.setHalfHeight(targetHalfHeight);
    const adjusted = { x: pos.x, y: pos.y + deltaHalf, z: pos.z };
    this.rigidBody.setTranslation(adjusted, true);
    this.rigidBody.setNextKinematicTranslation(adjusted);
    // Moving starts from the collider: left behind, it would drop the player.
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();
    this.currentHalfHeight = targetHalfHeight;
  }
}
