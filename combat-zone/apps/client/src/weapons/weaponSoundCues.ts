import { WEAPONS, type WeaponId } from "@combat-zone/game-config";
import type { HandlingSound } from "../audio/handlingSounds";

export interface SoundCue {
  /** Seconds into the animation, matching tools/blender/build_<weapon>.py. */
  readonly at: number;
  readonly sound: HandlingSound;
}

const cue = (at: number, sound: HandlingSound): SoundCue => ({ at, sound });

/** Heavier guns sound lower. */
export const HANDLING_PITCH: Readonly<Record<WeaponId, number>> = {
  pulse_rifle: 1.05,
  plasma_shotgun: 0.95,
  rail_sniper: 0.88,
  arc_pistol: 1.25,
  vortex_smg: 1.12,
  heavy_rifle: 0.82,
};

export const RELOAD_CUES: Readonly<Record<WeaponId, readonly SoundCue[]>> = {
  pulse_rifle: [
    cue(0.08, "rustle"),
    cue(0.54, "magOut"),
    cue(1.24, "magIn"),
    cue(1.56, "scrape"),
    cue(1.66, "boltBack"),
    cue(1.71, "boltHome"),
  ],
  plasma_shotgun: [
    cue(0.06, "rustle"),
    cue(0.67, "cellIn"),
    cue(1.17, "cellIn"),
    cue(1.67, "cellIn"),
    cue(1.99, "scrape"),
    cue(2.09, "pumpBack"),
    cue(2.23, "pumpHome"),
  ],
  rail_sniper: [
    cue(0.08, "rustle"),
    cue(0.56, "magOut"),
    cue(1.23, "magIn"),
    cue(1.71, "boltTurn"),
    cue(1.74, "scrape"),
    cue(1.84, "boltBack"),
    cue(1.91, "scrape"),
    cue(2.03, "boltHome"),
    cue(2.13, "boltLock"),
  ],
  arc_pistol: [
    cue(0.05, "rustle"),
    cue(0.17, "magOut"),
    cue(0.85, "magIn"),
    cue(1.05, "scrape"),
    cue(1.12, "boltBack"),
    cue(1.165, "boltHome"),
  ],
  vortex_smg: [
    cue(0.04, "rustle"),
    cue(0.25, "scrape"),
    cue(0.34, "boltBack"),
    cue(0.4, "boltLock"),
    cue(0.63, "magOut"),
    cue(1.16, "magIn"),
    cue(1.4, "slap"),
    cue(1.45, "boltHome"),
  ],
  heavy_rifle: [
    cue(0.05, "rustle"),
    cue(0.28, "boltTurn"),
    cue(0.49, "coverOpen"),
    cue(0.72, "magOut"),
    cue(1.31, "magIn"),
    cue(1.73, "coverShut"),
  ],
};

/** What the hands do after each shot; the shot itself is a recording. */
export const FIRE_CUES: Partial<Record<WeaponId, readonly SoundCue[]>> = {
  plasma_shotgun: [
    cue(0.22, "scrape"),
    cue(0.32, "pumpBack"),
    cue(0.51, "pumpHome"),
  ],
  rail_sniper: [
    cue(0.51, "boltTurn"),
    cue(0.54, "scrape"),
    cue(0.64, "boltBack"),
    cue(0.71, "scrape"),
    cue(0.83, "boltHome"),
    cue(0.93, "boltLock"),
  ],
};

/** After a stall, sounds older than this are dropped instead of piling up. */
const MAX_LATE_SECONDS = 0.12;

/** Follows the animations and reports each sound as its moment passes. */
export class WeaponSoundCues {
  private readonly play: (sound: HandlingSound, pitch: number) => void;
  private weaponId: WeaponId | null = null;
  private reloadTime = -1;
  private fireTime = -1;

  constructor(play: (sound: HandlingSound, pitch: number) => void) {
    this.play = play;
  }

  fired(weaponId: WeaponId): void {
    this.weaponId = weaponId;
    this.fireTime = 0;
  }

  /** Silences whatever was still to come: death, weapon switch, new round. */
  cancel(): void {
    this.reloadTime = -1;
    this.fireTime = -1;
  }

  update(
    weaponId: WeaponId | null,
    reloadProgress: number | null,
    deltaSeconds: number
  ): void {
    if (weaponId !== this.weaponId) {
      this.weaponId = weaponId;
      this.cancel();
    }
    if (!weaponId) {
      return;
    }
    if (reloadProgress !== null) {
      // The reload animation takes over from a pump or bolt cycle.
      this.fireTime = -1;
      const now = reloadProgress * WEAPONS[weaponId].reloadTimeSeconds;
      // Never backwards: a server correction must not repeat a sound.
      if (now > this.reloadTime) {
        this.playBetween(weaponId, RELOAD_CUES[weaponId], this.reloadTime, now);
        this.reloadTime = now;
      }
      return;
    }
    this.reloadTime = -1;
    const fireCues = FIRE_CUES[weaponId];
    if (this.fireTime >= 0 && fireCues) {
      const now = this.fireTime + deltaSeconds;
      this.playBetween(weaponId, fireCues, this.fireTime, now);
      this.fireTime = now;
    }
  }

  private playBetween(
    weaponId: WeaponId,
    cues: readonly SoundCue[],
    after: number,
    until: number
  ): void {
    for (const { at, sound } of cues) {
      if (at > after && at <= until && until - at <= MAX_LATE_SECONDS) {
        this.play(sound, HANDLING_PITCH[weaponId]);
      }
    }
  }
}
