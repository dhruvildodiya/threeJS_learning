import type { WeaponId } from "@combat-zone/game-config";

type Point = readonly [x: number, y: number];

/** Where hands go on a gun, in its model's units: x to the muzzle, y up. */
export interface CharacterGrip {
  readonly grip: Point;
  /** Where the supporting palm touches the gun. */
  readonly fore: Point;
  /** Palm up under the barrel, or wrapped around a handle from the left. */
  readonly support: "under" | "side";
  readonly magazine: Point;
  readonly muzzle: Point;
  /** Metres the grip is held in front of the shoulders. */
  readonly reach: number;
  /** How hard a shot throws the gun back, 1 being a rifle. */
  readonly kick: number;
}

export const HELD_WEAPON_SCALE = 0.36;

export const CHARACTER_GRIPS: Readonly<Record<WeaponId, CharacterGrip>> = {
  pulse_rifle: {
    grip: [0, 0],
    fore: [0.6, -0.04],
    support: "under",
    magazine: [0.4, -0.04],
    muzzle: [0.99, 0.22],
    reach: 0.25,
    kick: 1,
  },
  plasma_shotgun: {
    grip: [-0.03, 0],
    fore: [0.63, -0.02],
    support: "side",
    magazine: [0.65, -0.1],
    muzzle: [1.27, 0.4],
    reach: 0.25,
    kick: 2.2,
  },
  rail_sniper: {
    grip: [-0.2, 0.03],
    fore: [0.5, 0.05],
    support: "under",
    magazine: [0.23, -0.08],
    muzzle: [1.53, 0.18],
    reach: 0.22,
    kick: 2.6,
  },
  arc_pistol: {
    grip: [-0.04, 0],
    fore: [0.05, -0.04],
    support: "side",
    magazine: [-0.06, -0.14],
    muzzle: [0.82, 0.33],
    reach: 0.36,
    kick: 1.2,
  },
  vortex_smg: {
    grip: [-0.04, 0],
    fore: [0.49, -0.06],
    support: "side",
    magazine: [0.47, -0.25],
    muzzle: [0.67, 0.32],
    reach: 0.25,
    kick: 0.8,
  },
  heavy_rifle: {
    grip: [-0.14, 0],
    fore: [0.64, 0.07],
    support: "under",
    magazine: [0.33, -0.12],
    muzzle: [0.89, 0.3],
    reach: 0.24,
    kick: 1.3,
  },
};
