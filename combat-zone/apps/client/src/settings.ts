import { sanitizePlayerName } from "@combat-zone/shared";

export type GraphicsQuality = "low" | "high";

export interface GameSettings {
  readonly name: string;
  readonly sensitivity: number;
  readonly volume: number;
  readonly graphics: GraphicsQuality;
}

const STORAGE_KEY = "combat-zone:settings";
const DEFAULTS: GameSettings = { name: "", sensitivity: 0.0022, volume: 0.7, graphics: "high" };

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

export function loadSettings(): GameSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    return {
      name: sanitizePlayerName(raw.name),
      sensitivity: clampNumber(raw.sensitivity, 0.0005, 0.006, DEFAULTS.sensitivity),
      volume: clampNumber(raw.volume, 0, 1, DEFAULTS.volume),
      graphics: raw.graphics === "low" ? "low" : DEFAULTS.graphics,
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing: settings just will not persist.
  }
}
