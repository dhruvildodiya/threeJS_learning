export const TOUCH_BUTTONS = {
  fire: "Fire",
  "fire-left": "Left fire",
  aim: "Aim",
  jump: "Jump",
  crouch: "Crouch",
  reload: "Reload",
  "peek-left": "Peek left",
  "peek-right": "Peek right",
  score: "Scoreboard",
  pause: "Pause",
} as const;

export type TouchButtonId = keyof typeof TOUCH_BUTTONS;

/** Everything a player can place; the big ones come first, so buttons lie on top. */
export const TOUCH_PARTS = {
  map: "Mini-map",
  guns: "Health and guns",
  ...TOUCH_BUTTONS,
} as const;

export type TouchPartId = keyof typeof TOUCH_PARTS;

export interface TouchPlace {
  /** Centre as a share of the screen, so it fits any phone. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface TouchLayout {
  readonly hasLeftFire: boolean;
  /** Aims only while the button is down, instead of on until the next tap. */
  readonly holdToAim: boolean;
  /** How much sliding on these buttons turns the view, compared to the rest of
   *  the screen; 0 keeps the aim still. */
  readonly dragSpeeds: { readonly fire: number; readonly aim: number };
  /** What the player moved or resized; the rest keeps its usual spot. */
  readonly places: Readonly<Partial<Record<TouchPartId, TouchPlace>>>;
  /** What the player made fainter; the rest is fully visible. */
  readonly opacities: Readonly<Partial<Record<TouchPartId, number>>>;
}

export const TOUCH_LAYOUT_RANGES = {
  /** Never invisible: a lost button is hard to find again. */
  opacity: { min: 0.2, max: 1, step: 0.05 },
  scale: { min: 0.7, max: 1.6, step: 0.05 },
  dragSpeed: { min: 0, max: 2, step: 0.1 },
} as const;

export const DEFAULT_TOUCH_LAYOUT: TouchLayout = {
  hasLeftFire: false,
  holdToAim: false,
  dragSpeeds: { fire: 1, aim: 1 },
  places: {},
  opacities: {},
};

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseDragSpeed(raw: unknown): number {
  const { min, max } = TOUCH_LAYOUT_RANGES.dragSpeed;
  return isNumber(raw) ? clamp(raw, min, max) : 1;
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
  const saved = (raw ?? {}) as Partial<TouchLayout> & { opacity?: unknown };
  const { min, max } = TOUCH_LAYOUT_RANGES.opacity;
  const places: Partial<Record<TouchPartId, TouchPlace>> = {};
  const opacities: Partial<Record<TouchPartId, number>> = {};
  for (const id of Object.keys(TOUCH_PARTS) as TouchPartId[]) {
    const place = parsePlace(saved.places?.[id]);
    if (place) {
      places[id] = place;
    }
    // Older layouts had one value for all, which never faded the guns.
    const shared = id === "guns" ? undefined : saved.opacity;
    const opacity = saved.opacities ? saved.opacities[id] : shared;
    if (isNumber(opacity) && opacity < max) {
      opacities[id] = clamp(opacity, min, max);
    }
  }
  return {
    hasLeftFire: saved.hasLeftFire === true,
    holdToAim: saved.holdToAim === true,
    dragSpeeds: {
      fire: parseDragSpeed(saved.dragSpeeds?.fire),
      aim: parseDragSpeed(saved.dragSpeeds?.aim),
    },
    places,
    opacities,
  };
}
