import assert from "node:assert/strict";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import {
  PredictionReconciler,
  type ReconcilableController,
} from "../../apps/client/src/player/PredictionReconciler.ts";

const DEATH_SPOT = { positionX: 5, positionZ: 5 };
const SPAWN = { positionX: 25, positionZ: -25, yaw: 2 };

/** Someone who has played `inputs` inputs and is standing at the death spot. */
function playing(inputs: number) {
  const at = { x: 0, z: 0, yaw: 0 };
  let snaps = 0;
  const controller = {
    snapToServerSpawn(s) {
      snaps++;
      Object.assign(at, { x: s.positionX, z: s.positionZ, yaw: s.yaw });
    },
    setAuthoritativeState(s) {
      Object.assign(at, { x: s.positionX, z: s.positionZ });
    },
    getSimulationState: () => ({
      feetX: at.x,
      feetY: 0,
      feetZ: at.z,
      verticalVelocity: 0,
      isGrounded: true,
      isCrouching: false,
    }),
    restoreSimulationState() {},
    replayStep() {},
    addVisualCorrectionDelta() {},
    clearVisualCorrection() {},
  } as ReconcilableController;
  const reconciler = new PredictionReconciler();
  const receive = (lastProcessedInputSequence: number, extra = {}) =>
    reconciler.reconcile(
      {
        positionY: 0,
        velocityY: 0,
        yaw: 0,
        pitch: 0,
        isCrouching: false,
        isGrounded: true,
        isAlive: true,
        ...DEATH_SPOT,
        ...extra,
        lastProcessedInputSequence,
      } as PlayerStateSnapshot,
      controller,
      1 / 60
    ).reason;
  receive(-1);
  receive(inputs);
  return { at, receive, snapCount: () => snaps };
}

{
  const { at, receive, snapCount } = playing(600);
  assert.equal(receive(600, { isAlive: false }), "dead");
  assert.equal(receive(-1, SPAWN), "respawn");
  assert.deepEqual(at, { x: 25, z: -25, yaw: 2 }, "Must appear at the spawn");
  assert.equal(snapCount(), 2);

  // The new life is shorter than the last one, yet corrections must apply.
  receive(30, { ...SPAWN, positionZ: -22 });
  assert.equal(at.z, -22, "Must follow the server right after a respawn");
  receive(601, { ...SPAWN, positionZ: -20 });
  assert.equal(snapCount(), 2, "No second teleport later in the life");
  console.log("Respawn moves the player at once PASSED");
}

{
  const { at, receive } = playing(600);
  assert.equal(receive(-1, SPAWN), "respawn");
  assert.equal(at.x, 25);
  console.log("Respawn after a missed death PASSED");
}
