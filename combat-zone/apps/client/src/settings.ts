import { DEFAULT_ARENA_ID, type ArenaId } from "@combat-zone/game-config";
import {
  ArenaIdSchema,
  CHARACTER_COUNT,
  sanitizePlayerName,
} from "@combat-zone/shared";
import { parseBindings, type KeyBindings } from "./player/keyBindings";
import { isTouchDevice } from "./touch";
import { BOT_LEVELS, type BotLevel } from "./practice/botSkill";
import { parseTouchLayout, type TouchLayout } from "./touchLayout";

export type GraphicsQuality = "low" | "high";

export const CROSSHAIR_SHAPES = ["cross", "gap", "dot"] as const;
export const CROSSHAIR_COLORS = {
  white: "#f8fafc",
  green: "#4dff6a",
  cyan: "#3df0ff",
  yellow: "#ffe83d",
  pink: "#ff5fd2",
} as const;

export interface CrosshairSettings {
  /** Lines with a dot, lines only, or the dot only. */
  readonly shape: (typeof CROSSHAIR_SHAPES)[number];
  readonly color: keyof typeof CROSSHAIR_COLORS;
  /** Length of a line in pixels; the dot grows along with it. */
  readonly size: number;
}

export const GYRO_MODES = ["off", "scoped", "always"] as const;

/** Aiming by turning the phone. */
export interface GyroSettings {
  readonly mode: (typeof GYRO_MODES)[number];
  /** How far the view turns for every degree the phone turns. */
  readonly sensitivity: number;
  readonly isInverted: boolean;
}

/** Where to practise, and what stands there. */
export interface PracticeSettings {
  readonly arena: ArenaId;
  readonly hasBots: boolean;
  readonly level: BotLevel;
}

export interface GameSettings {
  readonly name: string;
  readonly characterId: number;
  readonly sensitivity: number;
  /** Multiplies the sensitivity while aiming down sights. */
  readonly aimSensitivity: number;
  /** The aim key opens and closes the scope instead of being held. PC only. */
  readonly tapToAim: boolean;
  /** Horizontal degrees on a 16:9 screen, the number players know. */
  readonly fieldOfView: number;
  readonly volume: number;
  readonly graphics: GraphicsQuality;
  readonly miniMap: boolean;
  readonly crosshair: CrosshairSettings;
  readonly bindings: KeyBindings;
  readonly touchLayout: TouchLayout;
  readonly gyro: GyroSettings;
  readonly practice: PracticeSettings;
}

export const SETTING_RANGES = {
  sensitivity: { min: 0.0005, max: 0.006, step: 0.0001 },
  aimSensitivity: { min: 0.3, max: 2, step: 0.05 },
  fieldOfView: { min: 80, max: 120, step: 1 },
  volume: { min: 0, max: 1, step: 0.05 },
  crosshairSize: { min: 4, max: 16, step: 1 },
  gyroSensitivity: { min: 0.3, max: 4, step: 0.1 },
} as const;

const STORAGE_KEY = "combat-zone:settings";

function inRange(
  value: unknown,
  { min, max }: { readonly min: number; readonly max: number },
  fallback: number
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

/** Fills in whatever is missing or broken in saved settings. */
export function parseSettings(raw: Record<string, unknown>): GameSettings {
  const crosshair = (raw.crosshair ?? {}) as Partial<CrosshairSettings>;
  const gyro = (raw.gyro ?? {}) as Partial<GyroSettings>;
  const practice = (raw.practice ?? {}) as Partial<PracticeSettings>;
  return {
    name: sanitizePlayerName(raw.name),
    characterId: Math.round(
      inRange(raw.characterId, { min: 0, max: CHARACTER_COUNT - 1 }, 2)
    ),
    sensitivity: inRange(raw.sensitivity, SETTING_RANGES.sensitivity, 0.0022),
    aimSensitivity: inRange(
      raw.aimSensitivity,
      SETTING_RANGES.aimSensitivity,
      1
    ),
    tapToAim: raw.tapToAim === true,
    fieldOfView: inRange(raw.fieldOfView, SETTING_RANGES.fieldOfView, 92),
    volume: inRange(raw.volume, SETTING_RANGES.volume, 0.7),
    graphics: raw.graphics === "low" ? "low" : "high",
    miniMap: raw.miniMap !== false,
    crosshair: {
      shape:
        CROSSHAIR_SHAPES.find((shape) => shape === crosshair.shape) ?? "cross",
      color:
        crosshair.color && Object.hasOwn(CROSSHAIR_COLORS, crosshair.color)
          ? crosshair.color
          : "white",
      size: inRange(crosshair.size, SETTING_RANGES.crosshairSize, 8),
    },
    bindings: parseBindings(raw.bindings),
    touchLayout: parseTouchLayout(raw.touchLayout),
    gyro: {
      mode: GYRO_MODES.find((mode) => mode === gyro.mode) ?? "off",
      sensitivity: inRange(
        gyro.sensitivity,
        SETTING_RANGES.gyroSensitivity,
        1.5
      ),
      isInverted: gyro.isInverted === true,
    },
    practice: {
      arena: ArenaIdSchema.catch(DEFAULT_ARENA_ID).parse(practice.arena),
      hasBots: practice.hasBots === true,
      level: BOT_LEVELS.find((level) => level === practice.level) ?? "easy",
    },
  };
}

export function loadSettings(): GameSettings {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parseSettings({
      // Phones start on Low until their owner chooses.
      ...(isTouchDevice() && { graphics: "low" }),
      ...((raw ?? {}) as Record<string, unknown>),
    });
  } catch {
    return parseSettings({});
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing: settings just will not persist.
  }
}
