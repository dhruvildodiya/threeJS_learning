export const TOUCH_BUTTONS = {
  fire: "Fire",
  "fire-left": "Left fire",
  aim: "Aim",
  jump: "Jump",
  crouch: "Crouch",
  reload: "Reload",
  score: "Scoreboard",
  pause: "Pause",
} as const;

export type TouchButtonId = keyof typeof TOUCH_BUTTONS;

/** Everything a player can place; the map comes first, so buttons lie on top. */
export const TOUCH_PARTS = { map: "Mini-map", ...TOUCH_BUTTONS } as const;

export type TouchPartId = keyof typeof TOUCH_PARTS;

export interface TouchPlace {
  /** Centre as a share of the screen, so it fits any phone. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface TouchLayout {
  readonly opacity: number;
  readonly hasLeftFire: boolean;
  /** Aims only while the button is down, instead of on until the next tap. */
  readonly holdToAim: boolean;
  /** What the player moved or resized; the rest keeps its usual spot. */
  readonly places: Readonly<Partial<Record<TouchPartId, TouchPlace>>>;
}

export const TOUCH_LAYOUT_RANGES = {
  /** Never invisible: a lost button is hard to find again. */
  opacity: { min: 0.2, max: 1, step: 0.05 },
  scale: { min: 0.7, max: 1.6, step: 0.05 },
} as const;

export const DEFAULT_TOUCH_LAYOUT: TouchLayout = {
  opacity: 1,
  hasLeftFire: false,
  holdToAim: false,
  places: {},
};

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parsePlace(raw: unknown): TouchPlace | null {
  const { x, y, scale } = (raw ?? {}) as Partial<TouchPlace>;
  if (!isNumber(x) || !isNumber(y) || !isNumber(scale)) {
    return null;
  }
  const { min, max } = TOUCH_LAYOUT_RANGES.scale;
  return {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, 1),
    scale: clamp(scale, min, max),
  };
}

/** Fills in whatever is missing or broken in a saved layout. */
export function parseTouchLayout(raw: unknown): TouchLayout {
  const saved = (raw ?? {}) as Partial<TouchLayout>;
  const { min, max } = TOUCH_LAYOUT_RANGES.opacity;
  const places: Partial<Record<TouchPartId, TouchPlace>> = {};
  for (const id of Object.keys(TOUCH_PARTS) as TouchPartId[]) {
    const place = parsePlace(saved.places?.[id]);
    if (place) {
      places[id] = place;
    }
  }
  return {
    opacity: isNumber(saved.opacity)
      ? clamp(saved.opacity, min, max)
      : DEFAULT_TOUCH_LAYOUT.opacity,
    hasLeftFire: saved.hasLeftFire === true,
    holdToAim: saved.holdToAim === true,
    places,
  };
}
