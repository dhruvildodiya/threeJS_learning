import type { MovementInput, PlayerStateSnapshot } from "@combat-zone/shared";
import { PendingInputBuffer } from "./PendingInputBuffer";
import type {
  AuthoritativeSimulationState,
  AuthoritativeSpawnState,
  PlayerSimulationState,
} from "./PlayerController";

export const POSITION_CORRECTION_EPSILON = 0.01;
export const VELOCITY_Y_CORRECTION_EPSILON = 0.15;
export const SNAP_CORRECTION_THRESHOLD = 2.5;

export interface PredictionDiagnostics {
  readonly lastSentSequence: number | null;
  readonly lastAcknowledgedSequence: number;
  readonly pendingInputCount: number;
  readonly predictionErrorDistance: number;
  readonly reconciliationCount: number;
}

export type ReconcileReason =
  | "initial_spawn"
  | "respawn"
  | "dead"
  | "outdated"
  | "negligible"
  | "reconciled";

export interface ReconcileOutcome {
  readonly applied: boolean;
  readonly reason: ReconcileReason;
  readonly errorDistance: number;
  readonly replayedCount: number;
}

export interface ReconcilableController {
  getSimulationState(): PlayerSimulationState;
  restoreSimulationState(state: PlayerSimulationState): void;
  setAuthoritativeState(state: AuthoritativeSimulationState): void;
  snapToServerSpawn(state: AuthoritativeSpawnState): void;
  replayStep(fixedDt: number, input: MovementInput): void;
  addVisualCorrectionDelta(dx: number, dy: number, dz: number): void;
  clearVisualCorrection(): void;
}

export class PredictionReconciler {
  private readonly pendingInputs: PendingInputBuffer;
  private lastSentSequence: number | null = null;
  private lastAcknowledgedSequence = -1;
  private lastAcknowledgedJump = false;
  private hasInitialServerState = false;
  private wasServerAlive = true;
  private reconciliationCount = 0;
  private lastPredictionError = 0;

  constructor(maxPendingInputs?: number) {
    this.pendingInputs = new PendingInputBuffer(maxPendingInputs);
  }

  recordSentInput(input: MovementInput): void {
    this.lastSentSequence = input.sequence;
    this.pendingInputs.push(input);
  }

  reconcile(
    snapshot: PlayerStateSnapshot,
    controller: ReconcilableController,
    fixedDt: number
  ): ReconcileOutcome {
    if (
      this.hasInitialServerState &&
      snapshot.lastProcessedInputSequence < this.lastAcknowledgedSequence
    ) {
      return {
        applied: false,
        reason: "outdated",
        errorDistance: this.lastPredictionError,
        replayedCount: 0,
      };
    }

    if (!this.hasInitialServerState) {
      this.hasInitialServerState = true;
      this.wasServerAlive = snapshot.isAlive;
      this.lastAcknowledgedSequence = snapshot.lastProcessedInputSequence;
      this.lastAcknowledgedJump = false;
      this.lastPredictionError = 0;
      this.pendingInputs.clear();

      controller.snapToServerSpawn({
        positionX: snapshot.positionX,
        positionY: snapshot.positionY,
        positionZ: snapshot.positionZ,
        velocityY: snapshot.velocityY,
        yaw: snapshot.yaw,
        pitch: snapshot.pitch,
        isCrouching: snapshot.isCrouching,
        isGrounded: snapshot.isGrounded,
        wasJumpPressed: false,
      });

      return {
        applied: true,
        reason: "initial_spawn",
        errorDistance: 0,
        replayedCount: 0,
      };
    }

    const preState = controller.getSimulationState();

    if (!snapshot.isAlive) {
      this.wasServerAlive = false;
      this.pendingInputs.clear();
      this.lastAcknowledgedSequence = Math.max(
        this.lastAcknowledgedSequence,
        snapshot.lastProcessedInputSequence
      );
      this.lastAcknowledgedJump = false;
      this.lastPredictionError = 0;

      const deadDist = Math.hypot(
        preState.feetX - snapshot.positionX,
        preState.feetY - snapshot.positionY,
        preState.feetZ - snapshot.positionZ
      );
      if (
        deadDist > POSITION_CORRECTION_EPSILON ||
        preState.isCrouching !== snapshot.isCrouching
      ) {
        controller.clearVisualCorrection();
        controller.setAuthoritativeState({
          positionX: snapshot.positionX,
          positionY: snapshot.positionY,
          positionZ: snapshot.positionZ,
          velocityY: snapshot.velocityY,
          isCrouching: snapshot.isCrouching,
          isGrounded: snapshot.isGrounded,
          wasJumpPressed: false,
        });
      }

      return {
        applied: true,
        reason: "dead",
        errorDistance: deadDist,
        replayedCount: 0,
      };
    }

    if (!this.wasServerAlive && snapshot.isAlive) {
      this.wasServerAlive = true;
      this.pendingInputs.clear();
      this.lastAcknowledgedSequence = snapshot.lastProcessedInputSequence;
      this.lastAcknowledgedJump = false;
      this.lastPredictionError = 0;

      controller.snapToServerSpawn({
        positionX: snapshot.positionX,
        positionY: snapshot.positionY,
        positionZ: snapshot.positionZ,
        velocityY: snapshot.velocityY,
        yaw: snapshot.yaw,
        pitch: snapshot.pitch,
        isCrouching: snapshot.isCrouching,
        isGrounded: snapshot.isGrounded,
        wasJumpPressed: false,
      });

      return {
        applied: true,
        reason: "respawn",
        errorDistance: 0,
        replayedCount: 0,
      };
    }

    const discardedJump = this.pendingInputs.acknowledgeUpTo(
      snapshot.lastProcessedInputSequence
    );
    if (discardedJump !== null) {
      this.lastAcknowledgedJump = discardedJump;
    }
    this.lastAcknowledgedSequence = snapshot.lastProcessedInputSequence;

    const remainingInputs = this.pendingInputs.getPendingInputs();
    const replayedCount = remainingInputs.length;

    controller.setAuthoritativeState({
      positionX: snapshot.positionX,
      positionY: snapshot.positionY,
      positionZ: snapshot.positionZ,
      velocityY: snapshot.velocityY,
      isCrouching: snapshot.isCrouching,
      isGrounded: snapshot.isGrounded,
      wasJumpPressed: this.lastAcknowledgedJump,
    });

    for (const input of remainingInputs) {
      controller.replayStep(fixedDt, input);
    }

    const replayedState = controller.getSimulationState();
    const errorDistance = Math.hypot(
      preState.feetX - replayedState.feetX,
      preState.feetY - replayedState.feetY,
      preState.feetZ - replayedState.feetZ
    );
    this.lastPredictionError = errorDistance;

    const bothGrounded = preState.isGrounded && replayedState.isGrounded;
    const stateMatches =
      preState.isCrouching === replayedState.isCrouching &&
      preState.isGrounded === replayedState.isGrounded &&
      (bothGrounded ||
        Math.abs(preState.verticalVelocity - replayedState.verticalVelocity) <=
          VELOCITY_Y_CORRECTION_EPSILON);

    if (errorDistance <= POSITION_CORRECTION_EPSILON && stateMatches) {
      controller.restoreSimulationState(preState);
      return {
        applied: false,
        reason: "negligible",
        errorDistance,
        replayedCount,
      };
    }

    this.reconciliationCount++;

    if (errorDistance >= SNAP_CORRECTION_THRESHOLD) {
      controller.clearVisualCorrection();
    } else {
      controller.addVisualCorrectionDelta(
        preState.feetX - replayedState.feetX,
        preState.feetY - replayedState.feetY,
        preState.feetZ - replayedState.feetZ
      );
    }

    return {
      applied: true,
      reason: "reconciled",
      errorDistance,
      replayedCount,
    };
  }

  getPendingInputs(): readonly MovementInput[] {
    return this.pendingInputs.getPendingInputs();
  }

  getDiagnostics(): PredictionDiagnostics {
    return {
      lastSentSequence: this.lastSentSequence,
      lastAcknowledgedSequence: this.lastAcknowledgedSequence,
      pendingInputCount: this.pendingInputs.getCount(),
      predictionErrorDistance: this.lastPredictionError,
      reconciliationCount: this.reconciliationCount,
    };
  }

  reset(): void {
    this.pendingInputs.clear();
    this.lastSentSequence = null;
    this.lastAcknowledgedSequence = -1;
    this.lastAcknowledgedJump = false;
    this.hasInitialServerState = false;
    this.wasServerAlive = true;
    this.reconciliationCount = 0;
    this.lastPredictionError = 0;
  }
}
