/** Smallest observed offset between server and local clocks; survives wrong PC clocks. */
let offsetMs = 0;
let lastServerTimeMs = 0;

export function observeServerTime(serverTimeMs: number): void {
  if (serverTimeMs > 0 && serverTimeMs !== lastServerTimeMs) {
    lastServerTimeMs = serverTimeMs;
    offsetMs = serverTimeMs - Date.now();
  }
}

export function estimateServerNow(): number {
  return Date.now() + offsetMs;
}
