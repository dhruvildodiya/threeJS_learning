import type { WeaponIdContract } from "@combat-zone/shared";
import { formatWeaponName } from "../../players/scoreboardUtils";
import { HeadshotIcon } from "./KillFeed";
import { WeaponIcon } from "./WeaponIcon";

export interface KillerInfo {
  readonly name: string;
  readonly weaponId: WeaponIdContract;
  readonly isHeadshot: boolean;
  /** What they had left, which tells you how close the fight was. */
  readonly health: number | null;
}

export interface DeathScreenProps {
  readonly killer: KillerInfo | null;
  readonly respawnSeconds: number;
  readonly respawnDelay: number;
}

export function DeathScreen({
  killer,
  respawnSeconds,
  respawnDelay,
}: DeathScreenProps) {
  const share = Math.min(1, respawnSeconds / Math.max(0.1, respawnDelay));
  return (
    <div className="death-screen" role="status">
      <div className="death-card">
        <p>{killer ? "Killed by" : "Eliminated"}</p>
        {killer && (
          <>
            <h2>{killer.name}</h2>
            <div className="death-means">
              <WeaponIcon weaponId={killer.weaponId} />
              <span>{formatWeaponName(killer.weaponId)}</span>
              {killer.isHeadshot && (
                <span className="death-headshot">
                  <HeadshotIcon /> Headshot
                </span>
              )}
            </div>
            {killer.health !== null && (
              <p>
                They had <strong>{killer.health}</strong> health left
              </p>
            )}
          </>
        )}
        <div className="death-respawn">
          <span>
            {respawnSeconds > 0
              ? `Back in ${Math.ceil(respawnSeconds)}`
              : "Respawning"}
          </span>
          <div>
            <div style={{ width: `${(1 - share) * 100}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}
