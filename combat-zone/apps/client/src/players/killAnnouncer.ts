const MULTI_KILL_WINDOW_MS = 4500;
const MULTI_KILL_TITLES = ["", "", "DOUBLE KILL", "TRIPLE KILL", "QUAD KILL"];

/** Turns the local player's kills into arena-style callouts. */
export class KillAnnouncer {
  private streak = 0;
  private chain = 0;
  private lastKillAtMs = Number.NEGATIVE_INFINITY;

  registerKill(nowMs: number): string | null {
    this.chain =
      nowMs - this.lastKillAtMs <= MULTI_KILL_WINDOW_MS ? this.chain + 1 : 1;
    this.lastKillAtMs = nowMs;
    this.streak++;

    if (this.chain >= 2) {
      return MULTI_KILL_TITLES[this.chain] ?? "RAMPAGE";
    }
    if (this.streak >= 3 && this.streak % 5 === 0) {
      return "UNSTOPPABLE";
    }
    return this.streak === 3 ? "KILLING SPREE" : null;
  }

  registerDeath(): void {
    this.streak = 0;
    this.chain = 0;
  }

  reset(): void {
    this.registerDeath();
    this.lastKillAtMs = Number.NEGATIVE_INFINITY;
  }
}
