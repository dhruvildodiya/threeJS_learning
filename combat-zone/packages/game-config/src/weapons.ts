export type WeaponId =
  | "pulse_rifle"
  | "plasma_shotgun"
  | "rail_sniper"
  | "arc_pistol"
  | "vortex_smg"
  | "heavy_rifle";

export type WeaponFireMode = "auto" | "single";

export type WeaponRangeCategory = "short" | "medium_long" | "long";

export interface WeaponDefinition {
  readonly id: WeaponId;
  readonly slot: number;
  readonly name: string;
  readonly damage: number;
  readonly headshotMultiplier: number;
  readonly pellets: number;
  readonly magazineSize: number;
  readonly reserveAmmo: number;
  readonly rpm: number;
  readonly reloadTimeSeconds: number;
  readonly fireMode: WeaponFireMode;
  readonly range: WeaponRangeCategory;
  readonly maxRange: number;
  readonly spreadRadians: number;
  readonly recoilPitch: number;
  readonly adsFov: number;
  readonly adsSpreadMultiplier: number;
}

export const WEAPONS: Readonly<Record<WeaponId, WeaponDefinition>> = {
  pulse_rifle: {
    id: "pulse_rifle",
    slot: 1,
    name: "Pulse Rifle",
    damage: 20,
    headshotMultiplier: 1.75,
    pellets: 1,
    magazineSize: 30,
    reserveAmmo: 120,
    rpm: 600,
    reloadTimeSeconds: 2,
    fireMode: "auto",
    range: "medium_long",
    maxRange: 120,
    spreadRadians: 0.012,
    recoilPitch: 0.018,
    adsFov: 46,
    adsSpreadMultiplier: 0.35,
  },
  plasma_shotgun: {
    id: "plasma_shotgun",
    slot: 2,
    name: "Plasma Shotgun",
    damage: 12,
    headshotMultiplier: 1.25,
    pellets: 8,
    magazineSize: 8,
    reserveAmmo: 32,
    rpm: 90,
    reloadTimeSeconds: 2.5,
    fireMode: "single",
    range: "short",
    maxRange: 35,
    spreadRadians: 0.085,
    recoilPitch: 0.065,
    adsFov: 52,
    adsSpreadMultiplier: 0.75,
  },
  rail_sniper: {
    id: "rail_sniper",
    slot: 3,
    name: "Rail Sniper",
    damage: 80,
    headshotMultiplier: 2,
    pellets: 1,
    magazineSize: 5,
    reserveAmmo: 20,
    rpm: 45,
    reloadTimeSeconds: 2.5,
    fireMode: "single",
    range: "long",
    maxRange: 220,
    spreadRadians: 0.001,
    recoilPitch: 0.095,
    adsFov: 24,
    adsSpreadMultiplier: 0.1,
  },
  arc_pistol: {
    id: "arc_pistol",
    slot: 4,
    name: "Arc Pistol",
    damage: 18,
    headshotMultiplier: 2,
    pellets: 1,
    magazineSize: 12,
    reserveAmmo: 60,
    rpm: 420,
    reloadTimeSeconds: 1.4,
    fireMode: "single",
    range: "short",
    maxRange: 80,
    spreadRadians: 0.015,
    recoilPitch: 0.022,
    adsFov: 50,
    adsSpreadMultiplier: 0.4,
  },
  vortex_smg: {
    id: "vortex_smg",
    slot: 5,
    name: "Vortex SMG",
    damage: 13,
    headshotMultiplier: 1.6,
    pellets: 1,
    magazineSize: 36,
    reserveAmmo: 144,
    rpm: 850,
    reloadTimeSeconds: 1.8,
    fireMode: "auto",
    range: "short",
    maxRange: 75,
    spreadRadians: 0.025,
    recoilPitch: 0.014,
    adsFov: 50,
    adsSpreadMultiplier: 0.45,
  },
  heavy_rifle: {
    id: "heavy_rifle",
    slot: 6,
    name: "Heavy Rifle",
    damage: 28,
    headshotMultiplier: 1.75,
    pellets: 1,
    magazineSize: 24,
    reserveAmmo: 96,
    rpm: 450,
    reloadTimeSeconds: 2.2,
    fireMode: "auto",
    range: "medium_long",
    maxRange: 135,
    spreadRadians: 0.016,
    recoilPitch: 0.028,
    adsFov: 44,
    adsSpreadMultiplier: 0.3,
  },
} as const;

export const WEAPON_LIST: readonly WeaponDefinition[] = [
  WEAPONS.pulse_rifle,
  WEAPONS.plasma_shotgun,
  WEAPONS.rail_sniper,
  WEAPONS.arc_pistol,
  WEAPONS.vortex_smg,
  WEAPONS.heavy_rifle,
] as const;
