import type { WeaponIdContract } from "@combat-zone/shared";

export interface WeaponIconProps {
  readonly weaponId: WeaponIdContract;
}

/** Side profile of the gun (tools/blender/render_icons.py), in the text color. */
export function WeaponIcon({ weaponId }: WeaponIconProps) {
  return (
    <i
      className="weapon-icon"
      style={{ maskImage: `url(/icons/weapons/${weaponId}.png)` }}
      aria-hidden="true"
    />
  );
}
