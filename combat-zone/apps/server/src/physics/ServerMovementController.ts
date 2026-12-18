import { MOVEMENT_CONFIG } from "@combat-zone/game-config";
import type { MovementInput } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";
import type { PlayerInputBuffer } from "./PlayerInputBuffer.js";
import {
  SERVER_FIXED_TIMESTEP,
  type ServerPhysicsWorld,
} from "./ServerPhysicsWorld.js";
import type { ServerPlayerPhysics } from "./ServerPlayerPhysics.js";

const MAX_SIMULATION_DELTA = 0.1;
const MAX_STEPS_PER_TICK = 4;
const MAX_FALL_SPEED = -30.0;
const GROUND_STICK_VELOCITY = -0.5;

interface PlayerMotionState {
  verticalVelocity: number;
  isGrounded: boolean;
  wasJumpPressed: boolean;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSprinting: boolean;
}

export class ServerMovementController {
  private readonly physicsWorld: ServerPhysicsWorld;
  private readonly playerPhysics: ServerPlayerPhysics;
  private readonly motionStates = new Map<string, PlayerMotionState>();
  private accumulator = 0;

  constructor(
    physicsWorld: ServerPhysicsWorld,
    playerPhysics: ServerPlayerPhysics
  ) {
    this.physicsWorld = physicsWorld;
    this.playerPhysics = playerPhysics;
  }

  addPlayer(sessionId: string, initialYaw: number, initialPitch: number): void {
    this.motionStates.set(sessionId, {
      verticalVelocity: 0,
      isGrounded: false,
      wasJumpPressed: false,
      yaw: initialYaw,
      pitch: initialPitch,
      isMoving: false,
      isSprinting: false,
    });
  }

  removePlayer(sessionId: string): void {
    this.motionStates.delete(sessionId);
  }

  clear(): void {
    this.motionStates.clear();
    this.accumulator = 0;
  }

  update(
    deltaSeconds: number,
    players: Map<string, PlayerState>,
    inputBuffer: PlayerInputBuffer
  ): number {
    const clampedDelta = Math.min(Math.max(deltaSeconds, 0), MAX_SIMULATION_DELTA);
    this.accumulator += clampedDelta;

    let steps = 0;
    while (
      this.accumulator >= SERVER_FIXED_TIMESTEP &&
      steps < MAX_STEPS_PER_TICK
    ) {
      this.stepSingleTick(players, inputBuffer, SERVER_FIXED_TIMESTEP);
      this.accumulator -= SERVER_FIXED_TIMESTEP;
      steps++;
    }

    if (steps >= MAX_STEPS_PER_TICK) {
      this.accumulator = Math.min(this.accumulator, SERVER_FIXED_TIMESTEP);
    }

    return steps;
  }

  stepSingleTick(
    players: Map<string, PlayerState>,
    inputBuffer: PlayerInputBuffer,
    fixedDt: number = SERVER_FIXED_TIMESTEP
  ): void {
    for (const [sessionId, playerState] of players.entries()) {
      const body = this.playerPhysics.getPlayer(sessionId);
      const motion = this.motionStates.get(sessionId);
      if (!body || !motion) {
        continue;
      }

      if (!playerState.isAlive) {
        motion.isMoving = false;
        motion.isSprinting = false;
        motion.wasJumpPressed = false;
        continue;
      }

      const stored = inputBuffer.getPlayerInput(sessionId);
      const input: MovementInput = stored
        ? stored.latestInput
        : {
            sequence: 0,
            forward: 0,
            right: 0,
            yaw: motion.yaw,
            pitch: motion.pitch,
            isSprinting: false,
            isCrouching: false,
            jump: false,
          };

      this.playerPhysics.updateCrouch(body, input.isCrouching);

      const fwdX = -Math.sin(input.yaw);
      const fwdZ = -Math.cos(input.yaw);
      const rightX = Math.cos(input.yaw);
      const rightZ = -Math.sin(input.yaw);

      let moveX = fwdX * input.forward + rightX * input.right;
      let moveZ = fwdZ * input.forward + rightZ * input.right;
      const lenSq = moveX * moveX + moveZ * moveZ;
      const hasInput = lenSq > 0.0001;

      if (hasInput) {
        const len = Math.sqrt(lenSq);
        moveX /= len;
        moveZ /= len;
      } else {
        moveX = 0;
        moveZ = 0;
      }

      const isSprinting =
        !body.isCrouching && input.isSprinting && input.forward > 0;
      const speed = body.isCrouching
        ? MOVEMENT_CONFIG.crouchSpeed
        : isSprinting
          ? MOVEMENT_CONFIG.sprintSpeed
          : MOVEMENT_CONFIG.walkSpeed;

      const jumpPressedNow = input.jump && !motion.wasJumpPressed;
      motion.wasJumpPressed = input.jump;

      if (motion.isGrounded && jumpPressedNow) {
        motion.verticalVelocity = MOVEMENT_CONFIG.jumpImpulse;
        motion.isGrounded = false;
      } else if (motion.isGrounded && motion.verticalVelocity < 0) {
        motion.verticalVelocity = GROUND_STICK_VELOCITY;
      }

      motion.verticalVelocity = Math.max(
        MAX_FALL_SPEED,
        motion.verticalVelocity + MOVEMENT_CONFIG.gravityY * fixedDt
      );

      const desiredTranslation = {
        x: moveX * speed * fixedDt,
        y: motion.verticalVelocity * fixedDt,
        z: moveZ * speed * fixedDt,
      };

      body.characterController.computeColliderMovement(
        body.collider,
        desiredTranslation
      );
      const corrected = body.characterController.computedMovement();
      const currentPos = body.rigidBody.translation();

      body.rigidBody.setNextKinematicTranslation({
        x: currentPos.x + corrected.x,
        y: currentPos.y + corrected.y,
        z: currentPos.z + corrected.z,
      });

      motion.isGrounded = body.characterController.computedGrounded();
      motion.yaw = input.yaw;
      motion.pitch = input.pitch;
      motion.isMoving = hasInput;
      motion.isSprinting = hasInput && isSprinting;
    }

    this.physicsWorld.step();

    for (const [sessionId, playerState] of players.entries()) {
      const body = this.playerPhysics.getPlayer(sessionId);
      const motion = this.motionStates.get(sessionId);
      if (!body || !motion) {
        continue;
      }

      const feet = this.playerPhysics.getFeetPosition(body);
      playerState.positionX = feet.x;
      playerState.positionY = feet.y;
      playerState.positionZ = feet.z;
      playerState.yaw = motion.yaw;
      playerState.pitch = motion.pitch;
      playerState.isMoving = motion.isMoving;
      playerState.isSprinting = motion.isSprinting;
      playerState.isCrouching = body.isCrouching;
      playerState.isGrounded = motion.isGrounded;
    }
  }
}
