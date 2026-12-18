import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { PHYSICS_GRAVITY_Y, type PhysicsWorld } from "../physics/PhysicsWorld";
import type { FirstPersonCamera } from "./FirstPersonCamera";
import type { MovementInputState } from "./InputManager";

export const PLAYER_WALK_SPEED = 5.0;
export const PLAYER_SPRINT_SPEED = 7.0;
export const PLAYER_CROUCH_SPEED = 2.5;
export const PLAYER_JUMP_VELOCITY = 5.5;

const CAPSULE_RADIUS = 0.35;
const STAND_HALF_HEIGHT = 0.55;
const CROUCH_HALF_HEIGHT = 0.28;
const STAND_EYE_HEIGHT = 1.62;
const CROUCH_EYE_HEIGHT = 1.08;
const MAX_FALL_SPEED = -30.0;
const GROUND_STICK_VELOCITY = -0.5;

export interface PlayerTelemetry {
  grounded: boolean;
  crouching: boolean;
  sprinting: boolean;
  speed: number;
  position: { x: number; y: number; z: number };
}

export class PlayerController {
  private readonly physicsWorld: PhysicsWorld;
  private readonly fpsCamera: FirstPersonCamera;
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
  private isDisposed = false;

  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly moveDir = new THREE.Vector3();
  private readonly feetPosition = new THREE.Vector3();

  constructor(physicsWorld: PhysicsWorld, fpsCamera: FirstPersonCamera) {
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

    this.fpsCamera.setOrientationFromQuaternion(quaternion);
    this.syncCamera();
  }

  fixedUpdate(fixedDt: number, input: MovementInputState): void {
    if (this.isDisposed) {
      return;
    }

    this.updateCrouchState(input.crouch);

    const targetEyeHeight = this.isCrouching
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    this.currentEyeHeight +=
      (targetEyeHeight - this.currentEyeHeight) * Math.min(1, fixedDt * 14);

    this.fpsCamera.getHorizontalVectors(this.forwardVec, this.rightVec);
    this.moveDir
      .set(0, 0, 0)
      .addScaledVector(this.forwardVec, input.forward)
      .addScaledVector(this.rightVec, input.strafe);

    const hasHorizontalInput = this.moveDir.lengthSq() > 0;
    if (hasHorizontalInput) {
      this.moveDir.normalize();
    }

    this.isSprinting = !this.isCrouching && input.sprint && input.forward > 0;
    const moveSpeed = this.isCrouching
      ? PLAYER_CROUCH_SPEED
      : this.isSprinting
        ? PLAYER_SPRINT_SPEED
        : PLAYER_WALK_SPEED;

    this.horizontalSpeed = hasHorizontalInput ? moveSpeed : 0;

    if (this.isGrounded && input.jump) {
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
      x: this.moveDir.x * moveSpeed * fixedDt,
      y: this.verticalVelocity * fixedDt,
      z: this.moveDir.z * moveSpeed * fixedDt,
    };

    this.characterController.computeColliderMovement(
      this.collider,
      desiredTranslation
    );

    const corrected = this.characterController.computedMovement();
    const currentPos = this.rigidBody.translation();

    this.rigidBody.setNextKinematicTranslation({
      x: currentPos.x + corrected.x,
      y: currentPos.y + corrected.y,
      z: currentPos.z + corrected.z,
    });

    this.isGrounded = this.characterController.computedGrounded();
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
    this.fpsCamera.updatePosition(this.feetPosition, this.currentEyeHeight);
  }

  getCollider(): RAPIER.Collider {
    return this.collider;
  }

  getIsCrouching(): boolean {
    return this.isCrouching;
  }

  getMovementSpreadPenalty(): number {
    if (!this.isGrounded) {
      return 0.055;
    }
    if (this.horizontalSpeed <= 0.1) {
      return 0;
    }
    const crouchScale = this.isCrouching ? 0.65 : 1.0;
    return 0.022 * (this.horizontalSpeed / PLAYER_WALK_SPEED) * crouchScale;
  }

  getTelemetry(): PlayerTelemetry {
    return {
      grounded: this.isGrounded,
      crouching: this.isCrouching,
      sprinting: this.isSprinting,
      speed: this.horizontalSpeed,
      position: {
        x: Number(this.feetPosition.x.toFixed(2)),
        y: Number(this.feetPosition.y.toFixed(2)),
        z: Number(this.feetPosition.z.toFixed(2)),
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
    this.rigidBody.setTranslation(
      { x: pos.x, y: pos.y + deltaHalf, z: pos.z },
      true
    );
    this.currentHalfHeight = targetHalfHeight;
  }
}
