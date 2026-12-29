import type { WeaponId } from "@combat-zone/game-config";

/** Models shown in other players' hands. */
export const WORLD_WEAPON_MODELS: Readonly<Record<WeaponId, string>> = {
  pulse_rifle: "/models/weapons/AR_1.gltf",
  plasma_shotgun: "/models/weapons/SMG_2.gltf",
  rail_sniper: "/models/weapons/Sniper_1.gltf",
  arc_pistol: "/models/weapons/Pistol_1.gltf",
  vortex_smg: "/models/weapons/SMG_1.gltf",
  heavy_rifle: "/models/weapons/AR_4.gltf",
};

export interface CasingStyle {
  readonly color: number;
  readonly size: number;
  /** Seconds after the shot: pump and bolt guns eject when they are cycled. */
  readonly delay: number;
}

export const WEAPON_CASINGS: Readonly<Record<WeaponId, CasingStyle>> = {
  pulse_rifle: { color: 0x7dd3fc, size: 0.8, delay: 0 },
  plasma_shotgun: { color: 0xea580c, size: 1.7, delay: 0.3 },
  rail_sniper: { color: 0xe9b44c, size: 1.8, delay: 0.62 },
  arc_pistol: { color: 0xe9b44c, size: 0.7, delay: 0 },
  vortex_smg: { color: 0xe9b44c, size: 0.75, delay: 0 },
  heavy_rifle: { color: 0xe9b44c, size: 1.3, delay: 0 },
};
