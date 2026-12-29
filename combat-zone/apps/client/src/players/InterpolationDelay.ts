export const MIN_INTERPOLATION_DELAY_MS = 100;
export const MAX_INTERPOLATION_DELAY_MS = 250;
/** Room for the next update to arrive a little later than the slowest recent one. */
const MARGIN_MS = 40;
const GAP_MEMORY_MS = 4000;
/** Longer pauses are a stopped match, not a slow connection. */
const MAX_GAP_MS = 1000;
const RISE_MS_PER_SECOND = 200;
const FALL_MS_PER_SECOND = 40;

/**
 * How far in the past other players are drawn. Smooth connections stay at the
 * minimum; when updates arrive unevenly it grows so opponents keep gliding
 * instead of freezing and jumping.
 */
export class InterpolationDelay {
  private delayMs: number;
  private slowestGapMs = 0;
  private lastTick: number | null = null;
  private lastAtMs = 0;

  constructor(private readonly minimumMs: number = MIN_INTERPOLATION_DELAY_MS) {
    this.delayMs = minimumMs;
  }

  get currentMs(): number {
    return this.delayMs;
  }

  push(tick: number, atMs: number): void {
    if (tick === this.lastTick) {
      return;
    }
    const gap = atMs - this.lastAtMs;
    if (this.lastTick !== null && tick > this.lastTick && gap <= MAX_GAP_MS) {
      const remembered = this.slowestGapMs * Math.exp(-gap / GAP_MEMORY_MS);
      this.slowestGapMs = Math.max(gap, remembered);
    }
    this.lastTick = tick;
    this.lastAtMs = atMs;
  }

  /** Moves gradually, so a change never looks like a jump. */
  update(deltaSeconds: number): void {
    const target = Math.max(
      this.minimumMs,
      Math.min(MAX_INTERPOLATION_DELAY_MS, this.slowestGapMs + MARGIN_MS)
    );
    this.delayMs =
      target > this.delayMs
        ? Math.min(target, this.delayMs + RISE_MS_PER_SECOND * deltaSeconds)
        : Math.max(target, this.delayMs - FALL_MS_PER_SECOND * deltaSeconds);
  }
}
