export const GAME_ROOM_NAME = "game_room" as const;

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface PlayerStateSnapshot {
  readonly sessionId: string;
  readonly joinedAt: number;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly velocityZ: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly health: number;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
  readonly isGrounded: boolean;
  readonly isAlive: boolean;
  readonly lastProcessedInputSequence: number;
}

export interface RoomSummary {
  readonly roomId: string;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly localPlayer: PlayerStateSnapshot | null;
  readonly remotePlayers: readonly PlayerStateSnapshot[];
  readonly players: readonly PlayerStateSnapshot[];
}

export {
  CAMERA_MAX_PITCH,
  CAMERA_MIN_PITCH,
  MOVEMENT_INPUT_MESSAGE,
  MovementInputSchema,
  normalizeYawAngle,
  type MovementInput,
} from "./movementInput.js";
