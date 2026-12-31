import { z } from "zod";

export const MOVEMENT_INPUT_MESSAGE = "movement_input" as const;

export const CAMERA_MIN_PITCH = -Math.PI / 2 + 0.05;
export const CAMERA_MAX_PITCH = Math.PI / 2 - 0.05;

export function normalizeYawAngle(angleRadians: number): number {
  if (!Number.isFinite(angleRadians)) {
    return 0;
  }
  const twoPi = Math.PI * 2;
  let normalized = angleRadians % twoPi;
  if (normalized > Math.PI) {
    normalized -= twoPi;
  } else if (normalized < -Math.PI) {
    normalized += twoPi;
  }
  return normalized;
}

export const MovementInputSchema = z
  .object({
    sequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    forward: z.number().finite().min(-1).max(1),
    right: z.number().finite().min(-1).max(1),
    yaw: z.number().finite().min(-Math.PI).max(Math.PI),
    pitch: z.number().finite().min(CAMERA_MIN_PITCH).max(CAMERA_MAX_PITCH),
    isSprinting: z.boolean(),
    isCrouching: z.boolean(),
    jump: z.boolean(),
    /** Left out by pages opened before aiming took time. */
    isAiming: z.boolean().optional(),
    /** Leaning: -1 left, 1 right. Left out by pages from before it existed. */
    peek: z.number().int().min(-1).max(1).optional(),
  })
  .strict();

export type MovementInput = z.infer<typeof MovementInputSchema>;
