/** What came of asking the phone for its motion sensor. */
export type GyroStatus = "ready" | "blocked" | "insecure" | "missing";

export interface GyroTurn {
  /** Radians the phone turned since the last call; left and up are positive. */
  yaw: number;
  pitch: number;
}

type MotionEventClass = typeof DeviceMotionEvent & {
  /** iPhones ask the player first, and only right after a tap. */
  requestPermission?: () => Promise<PermissionState>;
};

/** Slower than this is hand shake, in degrees per second. */
const STEADY_SPEED = 2;
/** A gap this long means readings were lost, not that the phone turned. */
const MAX_READING_SECONDS = 0.05;
/** Phones without a gyroscope send nothing, so waiting is the only way to tell. */
const FIRST_READING_TIMEOUT_MS = 1500;

function screenAngle(): number {
  // Older iPhones only know window.orientation.
  return screen.orientation?.angle ?? window.orientation ?? 0;
}

/**
 * Turns the phone's own axes (alpha around its width, beta around its height)
 * into turns of the picture, however the phone is held.
 */
export function gyroTurnRate(
  alpha: number,
  beta: number,
  angleDegrees: number
): GyroTurn {
  const angle = (angleDegrees * Math.PI) / 180;
  const pitch = alpha * Math.cos(angle) - beta * Math.sin(angle);
  const yaw = alpha * Math.sin(angle) + beta * Math.cos(angle);
  // Fades shake out instead of cutting it off, so slow aiming stays smooth.
  const steadiness = Math.min(1, Math.hypot(yaw, pitch) / STEADY_SPEED);
  const toRadians = (steadiness * Math.PI) / 180;
  return { yaw: yaw * toRadians, pitch: pitch * toRadians };
}

class GyroSensor {
  /** Off again while the phone was still asking for permission. */
  private isWanted = false;
  private isListening = false;
  private hasReading = false;
  private lastReadingAtMs = 0;
  private turn: GyroTurn = { yaw: 0, pitch: 0 };
  private starting: Promise<GyroStatus> | null = null;

  /** Call it from a tap: iPhones refuse to ask otherwise. */
  start(): Promise<GyroStatus> {
    this.isWanted = true;
    if (!this.starting) {
      const opening = this.open().finally(() => {
        if (this.starting === opening) {
          this.starting = null;
        }
      });
      this.starting = opening;
    }
    return this.starting;
  }

  stop(): void {
    this.isWanted = false;
    this.starting = null;
    this.isListening = false;
    window.removeEventListener("devicemotion", this.handleMotion);
    this.consumeTurn();
  }

  consumeTurn(): GyroTurn {
    const { turn } = this;
    this.turn = { yaw: 0, pitch: 0 };
    return turn;
  }

  private async open(): Promise<GyroStatus> {
    if (!window.isSecureContext) {
      return "insecure";
    }
    if (!("DeviceMotionEvent" in window)) {
      return "missing";
    }
    const motion = DeviceMotionEvent as MotionEventClass;
    if (motion.requestPermission) {
      const answer = await motion.requestPermission().catch(() => "denied");
      if (answer !== "granted") {
        return "blocked";
      }
    }
    if (this.isWanted && !this.isListening) {
      this.isListening = true;
      this.hasReading = false;
      window.addEventListener("devicemotion", this.handleMotion);
    }
    return (await this.waitForReading()) ? "ready" : "missing";
  }

  private async waitForReading(): Promise<boolean> {
    const deadline = performance.now() + FIRST_READING_TIMEOUT_MS;
    while (!this.hasReading && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return this.hasReading;
  }

  private readonly handleMotion = (event: DeviceMotionEvent): void => {
    const { alpha, beta } = event.rotationRate ?? {};
    if (typeof alpha !== "number" || typeof beta !== "number") {
      return;
    }
    if (!Number.isFinite(alpha) || !Number.isFinite(beta)) {
      return;
    }
    const seconds = Math.min(
      MAX_READING_SECONDS,
      Math.max(0, (event.timeStamp - this.lastReadingAtMs) / 1000)
    );
    this.lastReadingAtMs = event.timeStamp;
    this.hasReading = true;
    const rate = gyroTurnRate(alpha, beta, screenAngle());
    this.turn.yaw += rate.yaw * seconds;
    this.turn.pitch += rate.pitch * seconds;
  };
}

/** The phone has one, and permission counts for the whole page. */
export const gyroSensor = new GyroSensor();
