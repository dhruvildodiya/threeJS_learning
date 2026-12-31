import { MOVEMENT_CONFIG } from "./index.js";

export const STAND_EYE_HEIGHT = 1.62;
export const CROUCH_EYE_HEIGHT = 1.08;

/** Seconds from upright to fully leaned. */
const PEEK_SECONDS = 0.16;
/** Radians; a crouched body is shorter, so it leans further to see as much. */
const STAND_ANGLE = 0.42;
const CROUCH_ANGLE = 0.56;
/** Room a leaning head keeps from walls, in metres. */
export const PEEK_CLEARANCE = 0.2;

export interface Vector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Leaning around cover. An amount runs from -1, fully left, to 1, fully right.
 * The whole body tips over around the centre of its feet: the camera, the start
 * of a bullet and the body that can be hit all follow from the same angle.
 */
export function stepPeek(
  amount: number,
  wanted: number,
  deltaSeconds: number
): number {
  const step = deltaSeconds / PEEK_SECONDS;
  return amount < wanted
    ? Math.min(wanted, amount + step)
    : Math.max(wanted, amount - step);
}

export function getPeekAngle(amount: number, eyeHeight: number): number {
  const standing =
    (eyeHeight - CROUCH_EYE_HEIGHT) / (STAND_EYE_HEIGHT - CROUCH_EYE_HEIGHT);
  return amount * (CROUCH_ANGLE + (STAND_ANGLE - CROUCH_ANGLE) * standing);
}

/** Which way the body points up: straight, or tipped to the side. */
export function getPeekAxis(
  amount: number,
  eyeHeight: number,
  yaw: number
): Vector {
  const angle = getPeekAngle(amount, eyeHeight);
  const side = Math.sin(angle);
  return {
    x: Math.cos(yaw) * side,
    y: Math.cos(angle),
    z: -Math.sin(yaw) * side,
  };
}

/** How far leaning moves the eyes. */
export function getPeekOffset(
  amount: number,
  eyeHeight: number,
  yaw: number
): Vector {
  const length = eyeHeight - MOVEMENT_CONFIG.capsuleRadius;
  const axis = getPeekAxis(amount, eyeHeight, yaw);
  return { x: axis.x * length, y: (axis.y - 1) * length, z: axis.z * length };
}

/**
 * Stops a lean at the wall next to the player. `sweep` moves a ball with the
 * radius PEEK_CLEARANCE from the upright eyes along the offset, and returns the
 * share of the way it got, or null if nothing was in the way.
 */
export function limitPeek(
  amount: number,
  eyeHeight: number,
  yaw: number,
  sweep: (offset: Vector) => number | null
): number {
  if (amount === 0) {
    return 0;
  }
  const share = sweep(getPeekOffset(amount, eyeHeight, yaw));
  return share === null ? amount : amount * Math.max(0, Math.min(1, share));
}

/** Where a body that is upright around `centre` is once it leans. */
export function leanCapsule(
  centre: Vector,
  halfHeight: number,
  axis: Vector
): {
  readonly position: Vector;
  readonly rotation: Vector & { readonly w: number };
} {
  const length = Math.hypot(axis.z, axis.x, 1 + axis.y);
  return {
    position: {
      x: centre.x + axis.x * halfHeight,
      y: centre.y + (axis.y - 1) * halfHeight,
      z: centre.z + axis.z * halfHeight,
    },
    rotation: {
      x: axis.z / length,
      y: 0,
      z: -axis.x / length,
      w: (1 + axis.y) / length,
    },
  };
}

/** How far below the top of a body a point on it is, along the body. */
export function depthBelowTop(
  point: Vector,
  centre: Vector,
  halfHeight: number,
  axis: Vector
): number {
  const along =
    (point.x - centre.x) * axis.x +
    (point.y - centre.y + halfHeight) * axis.y +
    (point.z - centre.z) * axis.z;
  return halfHeight * 2 + MOVEMENT_CONFIG.capsuleRadius - along;
}
