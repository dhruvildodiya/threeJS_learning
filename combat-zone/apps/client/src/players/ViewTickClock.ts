const MAX_ENTRIES = 32;

/** Maps "what is on screen now" to the server tick it came from, for lag compensation. */
export class ViewTickClock {
  private delayMs: number;
  private entries: { atMs: number; tick: number }[] = [];

  constructor(delayMs: number) {
    this.delayMs = delayMs;
  }

  setDelay(delayMs: number): void {
    this.delayMs = delayMs;
  }

  push(tick: number, atMs: number): void {
    const last = this.entries[this.entries.length - 1];
    if (last && tick < last.tick) {
      this.entries = [];
    } else if (last && (tick === last.tick || atMs <= last.atMs)) {
      return;
    }
    this.entries.push({ atMs, tick });
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.shift();
    }
  }

  sample(nowMs: number): number | null {
    const target = nowMs - this.delayMs;
    const { entries } = this;
    if (entries.length === 0) {
      return null;
    }
    if (target <= entries[0].atMs) {
      return entries[0].tick;
    }
    for (let i = 1; i < entries.length; i++) {
      const a = entries[i - 1];
      const b = entries[i];
      if (target <= b.atMs) {
        const t = (target - a.atMs) / (b.atMs - a.atMs);
        return a.tick + (b.tick - a.tick) * t;
      }
    }
    return entries[entries.length - 1].tick;
  }

  clear(): void {
    this.entries = [];
  }
}
