import type { WeaponManagerSnapshot } from "../../weapons/WeaponManager";
import { keyLabel, type KeyBindings } from "../../player/keyBindings";
import type { TouchLayout } from "../../touchLayout";
import { placeStyle } from "./placeStyle";
import { WeaponIcon } from "./WeaponIcon";

const LOW_HEALTH_PERCENT = 30;
const LOW_AMMO_SHARE = 0.25;

export interface CombatHudProps {
  readonly health: number;
  readonly healthPercent: number;
  readonly weapons: WeaponManagerSnapshot | null;
  readonly bindings: KeyBindings;
  /** Makes the weapon list tappable, for touch screens. */
  readonly onSelectWeapon?: (slot: number) => void;
  /** Touch screens only: where the player put health and guns. */
  readonly layout: TouchLayout | null;
}

export function isLowOnAmmo(
  equipped: NonNullable<WeaponManagerSnapshot["equipped"]>
): boolean {
  return (
    equipped.ammoInMagazine <=
    equipped.definition.magazineSize * LOW_AMMO_SHARE
  );
}

/** Health on the left, the gun in hand on the right, reload by the crosshair. */
export function CombatHud({
  health,
  healthPercent,
  weapons,
  bindings,
  onSelectWeapon,
  layout,
}: CombatHudProps) {
  const isHurt = healthPercent <= LOW_HEALTH_PERCENT;
  const equipped = weapons?.equipped ?? null;
  const isLowAmmo = equipped !== null && isLowOnAmmo(equipped);

  const box = (
    <>
      <div className="hud-health" aria-label="Health">
        <strong className={isHurt ? "hud-danger" : undefined}>
          {Math.ceil(health)}
        </strong>
        <div className="hud-health-bar">
          <div className="hud-health-lost" style={{ width: `${healthPercent}%` }} />
          <div
            className={isHurt ? "hud-health-fill hud-danger" : "hud-health-fill"}
            style={{ width: `${healthPercent}%` }}
          />
        </div>
      </div>

      {equipped && (
        <div className="hud-weapon" aria-label="Weapon">
          <div className="hud-ammo">
            <strong className={isLowAmmo ? "hud-danger" : undefined}>
              {equipped.ammoInMagazine}
            </strong>
            <span>{equipped.reserveAmmo}</span>
          </div>
          <div className="hud-weapon-name">{equipped.name}</div>
          <ol className="hud-slots">
            {weapons?.weapons.map((weapon) => (
              <li
                key={weapon.id}
                className={
                  weapon.id === equipped.id ? "hud-slot-active" : undefined
                }
                aria-label={weapon.name}
                onPointerDown={
                  onSelectWeapon && (() => onSelectWeapon(weapon.slot))
                }
              >
                <WeaponIcon weaponId={weapon.id} />
                <span>
                  {keyLabel(
                    bindings[`weapon${weapon.slot}` as keyof KeyBindings]
                  )}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );

  return (
    <div className="combat-hud">
      {layout ? (
        <div className="hud-box" style={placeStyle("guns", layout)}>
          {box}
        </div>
      ) : (
        box
      )}

      {equipped?.isReloading ? (
        <div className="hud-reload" aria-label="Reloading">
          <div style={{ width: `${equipped.reloadProgress * 100}%` }} />
        </div>
      ) : (
        isLowAmmo && (
          <p className="hud-prompt">
            {equipped.reserveAmmo > 0 ? (
              <>
                <kbd>{keyLabel(bindings.reload)}</kbd> Reload
              </>
            ) : equipped.ammoInMagazine > 0 ? (
              "Last magazine"
            ) : (
              "Out of ammo"
            )}
          </p>
        )
      )}
    </div>
  );
}
