import type { PlayerStateSnapshot } from "@combat-zone/shared";

export const DEFAULT_INTERPOLATION_DELAY_MS = 100;
export const MAX_REMOTE_SNAPSHOTS = 32;
export const TELEPORT_SNAP_DISTANCE = 3.5;

export type SnapshotPushReason =
  | "buffered"
  | "initial"
  | "duplicate"
  | "outdated"
  | "death"
  | "respawn"
  | "teleport";

export interface SnapshotPushResult {
  readonly accepted: boolean;
  readonly snapped: boolean;
  readonly reason: SnapshotPushReason;
}

export interface BufferedRemoteSnapshot {
  readonly receivedAtMs: number;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly velocityZ: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
  readonly peek: number;
  readonly isGrounded: boolean;
  readonly isReloading: boolean;
  readonly isAlive: boolean;
}

export interface InterpolatedRemoteState {
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly velocityZ: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly isMoving: boolean;
  readonly isSprinting: boolean;
  readonly isCrouching: boolean;
  readonly peek: number;
  readonly isGrounded: boolean;
  readonly isReloading: boolean;
  readonly isAlive: boolean;
  readonly underflow: boolean;
}

export interface RemotePlayerDiagnostics {
  readonly bufferSize: number;
  readonly interpolationDelayMs: number;
  readonly underflowCount: number;
  readonly snapshotAgeMs: number;
  readonly snapCount: number;
}

export function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  } else if (delta < -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta;
}

export function lerpAngleShortestPath(
  from: number,
  to: number,
  alpha: number
): number {
  return from + shortestAngleDelta(from, to) * alpha;
}

function toBufferedSnapshot(
  snapshot: PlayerStateSnapshot,
  receivedAtMs: number
): BufferedRemoteSnapshot {
  return {
    receivedAtMs,
    positionX: snapshot.positionX,
    positionY: snapshot.positionY,
    positionZ: snapshot.positionZ,
    velocityX: snapshot.velocityX,
    velocityY: snapshot.velocityY,
    velocityZ: snapshot.velocityZ,
    yaw: snapshot.yaw,
    pitch: snapshot.pitch,
    isMoving: snapshot.isMoving,
    isSprinting: snapshot.isSprinting,
    isCrouching: snapshot.isCrouching,
    peek: snapshot.peek,
    isGrounded: snapshot.isGrounded,
    isReloading: snapshot.isReloading,
    isAlive: snapshot.isAlive,
  };
}

function isSameState(
  a: BufferedRemoteSnapshot,
  b: BufferedRemoteSnapshot
): boolean {
  return (
    a.positionX === b.positionX &&
    a.positionY === b.positionY &&
    a.positionZ === b.positionZ &&
    a.velocityX === b.velocityX &&
    a.velocityY === b.velocityY &&
    a.velocityZ === b.velocityZ &&
    a.yaw === b.yaw &&
    a.pitch === b.pitch &&
    a.isMoving === b.isMoving &&
    a.isSprinting === b.isSprinting &&
    a.isCrouching === b.isCrouching &&
    a.peek === b.peek &&
    a.isGrounded === b.isGrounded &&
    a.isReloading === b.isReloading &&
    a.isAlive === b.isAlive
  );
}

function toInterpolatedState(
  s: BufferedRemoteSnapshot,
  underflow: boolean
): InterpolatedRemoteState {
  return {
    positionX: s.positionX,
    positionY: s.positionY,
    positionZ: s.positionZ,
    velocityX: s.velocityX,
    velocityY: s.velocityY,
    velocityZ: s.velocityZ,
    yaw: s.yaw,
    pitch: s.pitch,
    isMoving: s.isMoving,
    isSprinting: s.isSprinting,
    isCrouching: s.isCrouching,
    peek: s.peek,
    isGrounded: s.isGrounded,
    isReloading: s.isReloading,
    isAlive: s.isAlive,
    underflow,
  };
}

export class RemoteSnapshotBuffer {
  private readonly maxSize: number;
  private interpolationDelayMs: number;
  private readonly teleportDistance: number;
  private snapshots: BufferedRemoteSnapshot[] = [];
  private latestReceivedAtMs: number | null = null;
  private underflowCount = 0;
  private isUnderflowing = false;
  private snapCount = 0;

  constructor(
    interpolationDelayMs: number = DEFAULT_INTERPOLATION_DELAY_MS,
    maxSize: number = MAX_REMOTE_SNAPSHOTS,
    teleportDistance: number = TELEPORT_SNAP_DISTANCE
  ) {
    this.interpolationDelayMs = Math.max(0, interpolationDelayMs);
    this.maxSize = Math.max(2, maxSize);
    this.teleportDistance = Math.max(0.1, teleportDistance);
  }

  setDelay(delayMs: number): void {
    this.interpolationDelayMs = delayMs;
  }

  push(
    snapshot: PlayerStateSnapshot,
    receivedAtMs: number
  ): SnapshotPushResult {
    const entry = toBufferedSnapshot(snapshot, receivedAtMs);

    if (this.snapshots.length === 0) {
      this.snapshots.push(entry);
      this.latestReceivedAtMs = receivedAtMs;
      this.isUnderflowing = false;
      this.snapCount++;
      return { accepted: true, snapped: true, reason: "initial" };
    }

    const last = this.snapshots[this.snapshots.length - 1];

    if (receivedAtMs < last.receivedAtMs) {
      return { accepted: false, snapped: false, reason: "outdated" };
    }

    if (receivedAtMs === last.receivedAtMs && isSameState(last, entry)) {
      return { accepted: false, snapped: false, reason: "duplicate" };
    }

    if (last.isAlive && !entry.isAlive) {
      this.snapshots = [entry];
      this.latestReceivedAtMs = receivedAtMs;
      this.isUnderflowing = false;
      this.snapCount++;
      return { accepted: true, snapped: true, reason: "death" };
    }

    if (!last.isAlive && entry.isAlive) {
      this.snapshots = [entry];
      this.latestReceivedAtMs = receivedAtMs;
      this.isUnderflowing = false;
      this.snapCount++;
      return { accepted: true, snapped: true, reason: "respawn" };
    }

    const distance = Math.hypot(
      entry.positionX - last.positionX,
      entry.positionY - last.positionY,
      entry.positionZ - last.positionZ
    );
    if (distance >= this.teleportDistance) {
      this.snapshots = [entry];
      this.latestReceivedAtMs = receivedAtMs;
      this.isUnderflowing = false;
      this.snapCount++;
      return { accepted: true, snapped: true, reason: "teleport" };
    }

    if (receivedAtMs === last.receivedAtMs) {
      this.snapshots[this.snapshots.length - 1] = entry;
    } else {
      this.snapshots.push(entry);
      if (this.snapshots.length > this.maxSize) {
        this.snapshots.splice(0, this.snapshots.length - this.maxSize);
      }
    }

    this.latestReceivedAtMs = receivedAtMs;
    this.isUnderflowing = false;
    return { accepted: true, snapped: false, reason: "buffered" };
  }

  sample(renderTimeMs: number): InterpolatedRemoteState | null {
    const count = this.snapshots.length;
    if (count === 0) {
      return null;
    }

    const targetTimeMs = renderTimeMs - this.interpolationDelayMs;
    const oldest = this.snapshots[0];
    const newest = this.snapshots[count - 1];

    if (count === 1 || targetTimeMs <= oldest.receivedAtMs) {
      this.isUnderflowing = false;
      return toInterpolatedState(oldest, false);
    }

    if (targetTimeMs >= newest.receivedAtMs) {
      if (!this.isUnderflowing) {
        this.isUnderflowing = true;
        this.underflowCount++;
      }
      if (count > 2) {
        this.snapshots.splice(0, count - 2);
      }
      return toInterpolatedState(newest, true);
    }

    this.isUnderflowing = false;

    let leftIndex = 0;
    for (let i = 0; i < count - 1; i++) {
      const a = this.snapshots[i];
      const b = this.snapshots[i + 1];
      if (a.receivedAtMs <= targetTimeMs && targetTimeMs <= b.receivedAtMs) {
        leftIndex = i;
        break;
      }
    }

    const a = this.snapshots[leftIndex];
    const b = this.snapshots[leftIndex + 1];

    if (leftIndex > 0) {
      this.snapshots.splice(0, leftIndex);
    }

    const span = b.receivedAtMs - a.receivedAtMs;
    const alpha =
      span > 0
        ? Math.max(0, Math.min(1, (targetTimeMs - a.receivedAtMs) / span))
        : 1;
    const activeFlags = alpha >= 0.5 ? b : a;

    return {
      positionX: a.positionX + (b.positionX - a.positionX) * alpha,
      positionY: a.positionY + (b.positionY - a.positionY) * alpha,
      positionZ: a.positionZ + (b.positionZ - a.positionZ) * alpha,
      velocityX: a.velocityX + (b.velocityX - a.velocityX) * alpha,
      velocityY: a.velocityY + (b.velocityY - a.velocityY) * alpha,
      velocityZ: a.velocityZ + (b.velocityZ - a.velocityZ) * alpha,
      yaw: lerpAngleShortestPath(a.yaw, b.yaw, alpha),
      pitch: a.pitch + (b.pitch - a.pitch) * alpha,
      isMoving: activeFlags.isMoving,
      isSprinting: activeFlags.isSprinting,
      isCrouching: activeFlags.isCrouching,
      peek: a.peek + (b.peek - a.peek) * alpha,
      isGrounded: activeFlags.isGrounded,
      isReloading: activeFlags.isReloading,
      isAlive: b.isAlive,
      underflow: false,
    };
  }

  getLatest(): BufferedRemoteSnapshot | null {
    return this.snapshots.length > 0
      ? this.snapshots[this.snapshots.length - 1]
      : null;
  }

  getDiagnostics(nowMs: number): RemotePlayerDiagnostics {
    const snapshotAgeMs =
      this.latestReceivedAtMs !== null
        ? Math.max(0, nowMs - this.latestReceivedAtMs)
        : 0;

    return {
      bufferSize: this.snapshots.length,
      interpolationDelayMs: this.interpolationDelayMs,
      underflowCount: this.underflowCount,
      snapshotAgeMs,
      snapCount: this.snapCount,
    };
  }

  clear(): void {
    this.snapshots = [];
    this.latestReceivedAtMs = null;
    this.isUnderflowing = false;
  }
}
