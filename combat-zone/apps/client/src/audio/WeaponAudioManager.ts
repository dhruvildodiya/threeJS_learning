import type { WeaponId } from "@combat-zone/game-config";

interface WeaponAudioConfig {
  readonly url: string;
  readonly volume: number;
  readonly maxDurationSeconds?: number;
}

const WEAPON_AUDIO_FILES: Readonly<Record<WeaponId, WeaponAudioConfig>> = {
  pulse_rifle: {
    url: "/audio/fclean-machine-gun-burst.mp3",
    volume: 0.55,
    maxDurationSeconds: 0.32,
  },
  plasma_shotgun: {
    url: "/audio/doom-shotgun.mp3",
    volume: 0.7,
  },
  rail_sniper: {
    url: "/audio/shot-and-reload-sniper.mp3",
    volume: 0.75,
  },
  arc_pistol: {
    url: "/audio/pistol-shotmp3.mp3",
    volume: 0.6,
  },
  vortex_smg: {
    url: "/audio/smg.mp3",
    volume: 0.5,
    maxDurationSeconds: 0.25,
  },
  heavy_rifle: {
    url: "/audio/machine-gun.mp3",
    volume: 0.6,
    maxDurationSeconds: 0.35,
  },
};

const RELOAD_AUDIO_URL = "/audio/reload.mp3";

export class WeaponAudioManager {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly buffers = new Map<WeaponId, AudioBuffer>();
  private reloadBuffer: AudioBuffer | null = null;
  private activeReloadSource: AudioBufferSourceNode | null = null;
  private loadingStarted = false;
  private isDisposed = false;

  playFire(weaponId: WeaponId): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }

    const buffer = this.buffers.get(weaponId);
    const config = WEAPON_AUDIO_FILES[weaponId];

    if (buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const gain = ctx.createGain();
      gain.gain.value = config.volume;

      source.connect(gain);
      gain.connect(this.masterGain);

      if (config.maxDurationSeconds !== undefined) {
        const dur = Math.min(buffer.duration, config.maxDurationSeconds);
        const now = ctx.currentTime;
        gain.gain.setValueAtTime(config.volume, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + dur);
        source.start(now, 0, dur);
      } else {
        source.start(ctx.currentTime);
      }
      return;
    }

    // Fallback mechanical click while MP3 is still decoding
    this.playMechanicalClick(320, 95, 0.08, 0.2);
  }

  playReloadStart(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }

    this.stopReload();

    if (this.reloadBuffer) {
      const source = ctx.createBufferSource();
      source.buffer = this.reloadBuffer;

      const gain = ctx.createGain();
      gain.gain.value = 0.65;

      source.connect(gain);
      gain.connect(this.masterGain);
      source.onended = () => {
        if (this.activeReloadSource === source) {
          this.activeReloadSource = null;
        }
      };
      this.activeReloadSource = source;
      source.start(ctx.currentTime);
      return;
    }

    this.playMechanicalClick(260, 140, 0.07, 0.22);
  }

  stopReload(): void {
    if (this.activeReloadSource) {
      try {
        this.activeReloadSource.stop();
      } catch {
        // Ignore if already stopped
      }
      this.activeReloadSource = null;
    }
  }

  playReloadComplete(): void {
    if (!this.reloadBuffer) {
      this.playMechanicalClick(360, 520, 0.08, 0.24);
    }
  }

  playEmptyClick(): void {
    this.playMechanicalClick(900, 350, 0.035, 0.16);
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.stopReload();
    this.reloadBuffer = null;
    this.buffers.clear();
    this.masterGain = null;
    if (this.context) {
      void this.context.close();
      this.context = null;
    }
  }

  private playMechanicalClick(
    startFreq: number,
    endFreq: number,
    duration: number,
    volume: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration);
  }

  private ensureContext(): AudioContext | null {
    if (this.isDisposed || typeof window === "undefined") {
      return null;
    }

    if (!this.context) {
      const AudioCtx = window.AudioContext;
      if (!AudioCtx) {
        return null;
      }
      this.context = new AudioCtx();
      this.masterGain = this.context.createGain();
      this.masterGain.gain.value = 0.7;
      this.masterGain.connect(this.context.destination);
    }

    if (this.context.state === "suspended") {
      void this.context.resume();
    }

    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadAll(this.context);
    }

    return this.context;
  }

  private async preloadAll(ctx: AudioContext): Promise<void> {
    const entries = Object.entries(WEAPON_AUDIO_FILES) as [
      WeaponId,
      WeaponAudioConfig,
    ][];

    await Promise.all([
      ...entries.map(async ([weaponId, config]) => {
        try {
          const response = await fetch(config.url);
          if (!response.ok || this.isDisposed) {
            return;
          }
          const arrayBuffer = await response.arrayBuffer();
          if (this.isDisposed) {
            return;
          }
          const decoded = await ctx.decodeAudioData(arrayBuffer);
          if (!this.isDisposed) {
            this.buffers.set(weaponId, decoded);
          }
        } catch (error) {
          console.warn(
            `[WeaponAudioManager] Could not load ${config.url}:`,
            error
          );
        }
      }),
      (async () => {
        try {
          const response = await fetch(RELOAD_AUDIO_URL);
          if (!response.ok || this.isDisposed) {
            return;
          }
          const arrayBuffer = await response.arrayBuffer();
          if (this.isDisposed) {
            return;
          }
          const decoded = await ctx.decodeAudioData(arrayBuffer);
          if (!this.isDisposed) {
            this.reloadBuffer = decoded;
          }
        } catch (error) {
          console.warn(
            `[WeaponAudioManager] Could not load ${RELOAD_AUDIO_URL}:`,
            error
          );
        }
      })(),
    ]);
  }
}
