import type { WeaponId } from "@combat-zone/game-config";

export const BOT_LEVELS = ["easy", "normal", "hard"] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

/** Bullets hurt the same on every level; only the shooter differs. */
export interface BotSkill {
  /** From seeing the player to the first shot. */
  readonly reactionSeconds: number;
  /** How far off the aim wanders once it has settled, in radians. */
  readonly aimError: number;
  readonly turnRadiansPerSecond: number;
  /** How closely the aim follows someone running sideways. */
  readonly tracking: number;
  readonly burstShots: number;
  readonly burstPauseSeconds: number;
  /** How many bots may fire at the player at the same time. */
  readonly attackers: number;
  readonly crouches: boolean;
  readonly weapons: readonly WeaponId[];
}

/** No sniper: dying to one shot from nowhere teaches nothing. */
const ALL_WEAPONS: readonly WeaponId[] = [
  "pulse_rifle",
  "heavy_rifle",
  "vortex_smg",
  "arc_pistol",
  "plasma_shotgun",
];

export const BOT_SKILLS: Readonly<Record<BotLevel, BotSkill>> = {
  easy: {
    reactionSeconds: 0.9,
    aimError: 0.12,
    turnRadiansPerSecond: 3,
    tracking: 4,
    burstShots: 3,
    burstPauseSeconds: 1.1,
    attackers: 1,
    crouches: false,
    weapons: ["pulse_rifle", "vortex_smg", "arc_pistol"],
  },
  normal: {
    reactionSeconds: 0.55,
    aimError: 0.065,
    turnRadiansPerSecond: 5,
    tracking: 7,
    burstShots: 5,
    burstPauseSeconds: 0.7,
    attackers: 2,
    crouches: true,
    weapons: ALL_WEAPONS,
  },
  hard: {
    reactionSeconds: 0.3,
    aimError: 0.028,
    turnRadiansPerSecond: 8,
    tracking: 12,
    burstShots: 8,
    burstPauseSeconds: 0.4,
    attackers: 3,
    crouches: true,
    weapons: ALL_WEAPONS,
  },
};
