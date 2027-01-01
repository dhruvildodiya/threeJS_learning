import type { ArenaId } from "@combat-zone/game-config";

/** A colour for each quarter of the arena, so players know where they are. */
export interface ZoneColors {
  readonly northEast: number;
  readonly northWest: number;
  readonly southWest: number;
  readonly southEast: number;
}

export interface ArenaTheme {
  readonly zones: ZoneColors;
  /** Under a roof with rows of lamps, instead of neon under the sky. */
  readonly isIndoors: boolean;
  /** The fog, and the glow on the horizon. */
  readonly haze: number;
  readonly fogDensity: number;
  readonly light: {
    readonly fromAbove: number;
    readonly fromBelow: number;
    readonly ambient: number;
    readonly key: number;
    readonly keyIntensity: number;
    readonly fill: number;
    readonly fillIntensity: number;
    readonly centre: number;
    readonly centreIntensity: number;
  };
}

const TEAM_ONE_END = 0x4f9fd6;
const TEAM_TWO_END = 0xf0a040;

export const ARENA_THEMES: Readonly<Record<ArenaId, ArenaTheme>> = {
  neon_outpost: {
    // Matching the spawn names in the arena model.
    zones: {
      northEast: 0x18d4ff,
      northWest: 0x5480ff,
      southWest: 0xff6a1f,
      southEast: 0xffe3b8,
    },
    isIndoors: false,
    haze: 0x141d33,
    fogDensity: 0.012,
    light: {
      fromAbove: 0xa9c4f5,
      fromBelow: 0x3b4560,
      ambient: 1.35,
      key: 0xdbe7ff,
      keyIntensity: 2,
      fill: 0x5b8dff,
      fillIntensity: 0.55,
      centre: 0xe879f9,
      centreIntensity: 12,
    },
  },
  freight_depot: {
    zones: {
      northEast: TEAM_ONE_END,
      northWest: TEAM_ONE_END,
      southWest: TEAM_TWO_END,
      southEast: TEAM_TWO_END,
    },
    isIndoors: true,
    haze: 0x1c1f26,
    fogDensity: 0.009,
    light: {
      fromAbove: 0xe2e4e8,
      fromBelow: 0x6a625a,
      ambient: 1.2,
      key: 0xdfe8ff,
      keyIntensity: 1.4,
      fill: 0xffd9a0,
      fillIntensity: 0.5,
      centre: 0xffd9a0,
      centreIntensity: 10,
    },
  },
};
