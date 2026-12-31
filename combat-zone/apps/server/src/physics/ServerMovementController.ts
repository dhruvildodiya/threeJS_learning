import { MOVEMENT_CONFIG, ShotAccuracy, stepPeek } from "@combat-zone/game-config";
import type { MovementInput } from "@combat-zone/shared";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";
import type { PlayerInputBuffer } from "./PlayerInputBuffer.js";
import {
  SERVER_FIXED_TIMESTEP,
  type ServerPhysicsWorld,
} from "./ServerPhysicsWorld.js";
import type {
  ServerPlayerBody,
  ServerPlayerPhysics,
} from "./ServerPlayerPhysics.js";

/**
 * A busy or small server can pause for a moment. Everything up to this long is
 * caught up afterwards; skipping it would leave every player lagging behind.
 */
const MAX_SIMULATION_DELTA = 0.25;
const MAX_STEPS_PER_TICK = 15;
const MAX_FALL_SPEED = -30.0;
const GROUND_STICK_VELOCITY = -0.5;
/**
 * Each player may simulate one input per server tick. Unused steps bank up to
 * MAX_STEP_BUDGET so a network hiccup can catch up, while the small surplus only
 * absorbs clock drift. This also stops clients moving faster by sending more inputs.
 */
const STEP_BUDGET_PER_TICK = 1.03;
const MAX_STEP_BUDGET = 12;
const MAX_INPUTS_PER_TICK = 4;
/** Ticks without input before the server stops waiting and idles the player. */
const STARVATION_TICKS = 12;

interface PlayerMotionState {
  verticalVelocity: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  isGrounded: boolean;
  wasJumpPressed: boolean;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSprinting: boolean;
  lastProcessedInputSequence: number;
  stepBudget: number;
  starvedTicks: number;
  isAiming: boolean;
  wantedPeek: number;
  /** Before the walls have their say. */
  peek: number;
  /** What came of it. */
  allowedPeek: number;
  readonly accuracy: ShotAccuracy;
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
      velocityX: 0,
      velocityY: 0,
      velocityZ: 0,
      isGrounded: false,
      wasJumpPressed: false,
      yaw: initialYaw,
      pitch: initialPitch,
      isMoving: false,
      isSprinting: false,
      lastProcessedInputSequence: -1,
      stepBudget: 0,
      starvedTicks: STARVATION_TICKS,
      isAiming: false,
      wantedPeek: 0,
      peek: 0,
      allowedPeek: 0,
      accuracy: new ShotAccuracy(),
    });
  }

  resetPlayer(sessionId: string, yaw: number, pitch: number): void {
    this.addPlayer(sessionId, yaw, pitch);
  }

  removePlayer(sessionId: string): void {
    this.motionStates.delete(sessionId);
  }

  getAccuracy(sessionId: string): ShotAccuracy | null {
    return this.motionStates.get(sessionId)?.accuracy ?? null;
  }

  /**
   * Plays the inputs a player sent before pulling the trigger, so the shot
   * leaves from the place, stance and accuracy they saw.
   */
  catchUp(
    sessionId: string,
    playerState: PlayerState,
    inputBuffer: PlayerInputBuffer
  ): void {
    const body = this.playerPhysics.getPlayer(sessionId);
    const motion = this.motionStates.get(sessionId);
    if (!body || !motion || !playerState.isAlive) {
      return;
    }
    if (
      this.processInputs(sessionId, body, motion, inputBuffer, MAX_STEP_BUDGET) > 0
    ) {
      motion.starvedTicks = 0;
      this.publish(playerState, body, motion);
    }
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
        motion.velocityX = 0;
        motion.velocityY = 0;
        motion.velocityZ = 0;
        motion.isMoving = false;
        motion.isSprinting = false;
        motion.wasJumpPressed = false;
        continue;
      }

      motion.stepBudget = Math.min(
        MAX_STEP_BUDGET,
        motion.stepBudget + STEP_BUDGET_PER_TICK
      );

      const processed = this.processInputs(
        sessionId,
        body,
        motion,
        inputBuffer,
        MAX_INPUTS_PER_TICK,
        fixedDt
      );

      if (processed > 0) {
        motion.starvedTicks = 0;
      } else if (motion.starvedTicks < STARVATION_TICKS) {
        motion.starvedTicks++;
      } else if (motion.stepBudget >= 1) {
        // Client went silent: stand still (but keep falling) instead of running on.
        motion.stepBudget -= 1;
        this.simulateInput(
          body,
          motion,
          {
            sequence: 0,
            forward: 0,
            right: 0,
            yaw: motion.yaw,
            pitch: motion.pitch,
            isSprinting: false,
            isCrouching: body.isCrouching,
            jump: false,
            isAiming: motion.isAiming,
            peek: motion.wantedPeek,
          },
          fixedDt
        );
      }
    }

    for (const [sessionId, playerState] of players.entries()) {
      const body = this.playerPhysics.getPlayer(sessionId);
      const motion = this.motionStates.get(sessionId);
      if (!body || !motion) {
        continue;
      }

      this.publish(playerState, body, motion);
    }
  }

  private processInputs(
    sessionId: string,
    body: ServerPlayerBody,
    motion: PlayerMotionState,
    inputBuffer: PlayerInputBuffer,
    limit: number,
    fixedDt: number = SERVER_FIXED_TIMESTEP
  ): number {
    let processed = 0;
    while (motion.stepBudget >= 1 && processed < limit) {
      const input = inputBuffer.takeNextInput(sessionId);
      if (!input) {
        break;
      }
      this.simulateInput(body, motion, input, fixedDt);
      motion.lastProcessedInputSequence = input.sequence;
      motion.stepBudget -= 1;
      processed++;
    }
    return processed;
  }

  private publish(
    playerState: PlayerState,
    body: ServerPlayerBody,
    motion: PlayerMotionState
  ): void {
    const feet = this.playerPhysics.getFeetPosition(body);
    if (playerState.positionX !== feet.x) playerState.positionX = feet.x;
    if (playerState.positionY !== feet.y) playerState.positionY = feet.y;
    if (playerState.positionZ !== feet.z) playerState.positionZ = feet.z;
    if (playerState.velocityX !== motion.velocityX) {
      playerState.velocityX = motion.velocityX;
    }
    if (playerState.velocityY !== motion.velocityY) {
      playerState.velocityY = motion.velocityY;
    }
    if (playerState.velocityZ !== motion.velocityZ) {
      playerState.velocityZ = motion.velocityZ;
    }
    if (playerState.yaw !== motion.yaw) playerState.yaw = motion.yaw;
    if (playerState.pitch !== motion.pitch) playerState.pitch = motion.pitch;
    if (playerState.isMoving !== motion.isMoving) {
      playerState.isMoving = motion.isMoving;
    }
    if (playerState.isSprinting !== motion.isSprinting) {
      playerState.isSprinting = motion.isSprinting;
    }
    if (playerState.isCrouching !== body.isCrouching) {
      playerState.isCrouching = body.isCrouching;
    }
    if (playerState.peek !== motion.allowedPeek) {
      playerState.peek = motion.allowedPeek;
    }
    if (playerState.isGrounded !== motion.isGrounded) {
      playerState.isGrounded = motion.isGrounded;
    }
    if (
      playerState.lastProcessedInputSequence !==
      motion.lastProcessedInputSequence
    ) {
      playerState.lastProcessedInputSequence =
        motion.lastProcessedInputSequence;
    }
  }

  private simulateInput(
    body: ServerPlayerBody,
    motion: PlayerMotionState,
    input: MovementInput,
    fixedDt: number
  ): void {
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
      desiredTranslation,
      // Players never block each other: clients cannot predict those collisions.
      this.physicsWorld.rapier.QueryFilterFlags.EXCLUDE_KINEMATIC
    );
    const corrected = body.characterController.computedMovement();
    const currentPos = body.rigidBody.translation();

    const nextPos = {
      x: currentPos.x + corrected.x,
      y: currentPos.y + corrected.y,
      z: currentPos.z + corrected.z,
    };
    // Applied immediately because several inputs may run within one tick.
    body.rigidBody.setTranslation(nextPos, true);
    body.rigidBody.setNextKinematicTranslation(nextPos);
    this.physicsWorld.world.propagateModifiedBodyPositionsToColliders();

    const invDt = fixedDt > 0 ? 1 / fixedDt : 0;
    const vx = corrected.x * invDt;
    const vy = corrected.y * invDt;
    const vz = corrected.z * invDt;
    motion.velocityX = Math.abs(vx) < 0.02 ? 0 : vx;
    motion.velocityY = Math.abs(vy) < 0.02 ? 0 : vy;
    motion.velocityZ = Math.abs(vz) < 0.02 ? 0 : vz;
    motion.isGrounded = body.characterController.computedGrounded();
    motion.yaw = input.yaw;
    motion.pitch = input.pitch;
    motion.isMoving = hasInput;
    motion.isSprinting = hasInput && isSprinting;
    motion.isAiming = input.isAiming ?? false;
    // Nobody runs leaning over.
    motion.wantedPeek = isSprinting ? 0 : (input.peek ?? 0);
    motion.peek = stepPeek(motion.peek, motion.wantedPeek, fixedDt);
    motion.allowedPeek = this.playerPhysics.updatePeek(
      body,
      motion.peek,
      motion.yaw
    );
    motion.accuracy.step(
      {
        isGrounded: motion.isGrounded,
        isMoving: motion.isMoving,
        isSprinting: motion.isSprinting,
        isCrouching: body.isCrouching,
      },
      motion.isAiming,
      fixedDt
    );
  }
}
