import type { WeaponId } from "@combat-zone/game-config";
import type * as THREE from "three";
import { MENU_SOUNDS, type MenuSound } from "./menuSounds";
import {
  HANDLING_SOUNDS,
  RELOAD_CLIPS,
  type HandlingSound,
  type SoundLayer,
} from "./handlingSounds";

interface Position {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface WeaponAudioConfig {
  readonly url: string;
  readonly volume: number;
  readonly maxDurationSeconds?: number;
  /**
   * For your own shots: full volume until `hold`, silent by `end`. Cuts off the
   * pump or bolt in the recording, which plays separately, timed to the hands.
   */
  readonly fade?: { readonly hold: number; readonly end: number };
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
    fade: { hold: 0.2, end: 0.6 },
  },
  rail_sniper: {
    url: "/audio/shot-and-reload-sniper.mp3",
    volume: 0.75,
    fade: { hold: 0.45, end: 0.78 },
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

interface Recording {
  readonly buffer: AudioBuffer;
  /** Where the sound begins; files have up to 0.17 s of silence in front. */
  readonly start: number;
}

function toRecording(buffer: AudioBuffer, threshold = 0.1): Recording {
  const samples = buffer.getChannelData(0);
  const first = samples.findIndex((sample) => Math.abs(sample) > threshold);
  // Keep a few milliseconds of the attack.
  return { buffer, start: Math.max(0, first / buffer.sampleRate - 0.004) };
}

export class WeaponAudioManager {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly buffers = new Map<WeaponId, Recording>();
  private reloadRecording: Recording | null = null;
  private loadingStarted = false;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.7;
  private isDisposed = false;

  preload(): void {
    this.ensureContext();
  }

  playFire(weaponId: WeaponId): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }

    const recording = this.buffers.get(weaponId);
    if (!recording) {
      return;
    }
    const { buffer, start } = recording;
    const { volume, maxDurationSeconds, fade } = WEAPON_AUDIO_FILES[weaponId];
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(this.masterGain);

    const now = ctx.currentTime;
    const duration = Math.min(
      buffer.duration - start,
      fade?.end ?? maxDurationSeconds ?? Infinity
    );
    gain.gain.setValueAtTime(volume, now);
    if (fade || maxDurationSeconds !== undefined) {
      gain.gain.setValueAtTime(volume, now + (fade?.hold ?? 0));
      gain.gain.exponentialRampToValueAtTime(0.01, now + duration);
    }
    source.start(now, start, duration);
  }

  setMasterVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain) {
      this.masterGain.gain.value = this.volume;
    }
  }

  /** Call once per frame so enemy sounds come from the right direction. */
  updateListener(camera: THREE.Camera): void {
    const listener = this.context?.listener;
    if (!listener?.positionX) {
      return;
    }
    const e = camera.matrixWorld.elements;
    listener.positionX.value = e[12];
    listener.positionY.value = e[13];
    listener.positionZ.value = e[14];
    listener.forwardX.value = -e[8];
    listener.forwardY.value = -e[9];
    listener.forwardZ.value = -e[10];
    listener.upX.value = e[4];
    listener.upY.value = e[5];
    listener.upZ.value = e[6];
  }

  playRemoteFire(weaponId: WeaponId, position: Position): void {
    const ctx = this.ensureContext();
    const recording = this.buffers.get(weaponId);
    if (!ctx || !recording) {
      return;
    }
    const { buffer, start } = recording;
    const config = WEAPON_AUDIO_FILES[weaponId];
    const output = this.createSpatialOutput(ctx, position, 9);
    if (!output) {
      return;
    }
    const now = ctx.currentTime;
    const duration = Math.min(
      buffer.duration - start,
      config.maxDurationSeconds ?? Infinity
    );
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = 0.95 + Math.random() * 0.1;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(config.volume * 1.3, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + duration);
    source.connect(gain);
    gain.connect(output);
    source.onended = () => output.disconnect();
    source.start(now, start, duration);
  }

  /** Position null = the local player's own (quieter) step. */
  playFootstep(position: Position | null, isSprinting: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }
    const output = position
      ? this.createSpatialOutput(ctx, position, 4)
      : this.masterGain;
    if (!output) {
      return;
    }
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer(ctx);
    source.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = isSprinting ? 620 : 420;
    const gain = ctx.createGain();
    const volume = (position ? 0.9 : 0.16) * (isSprinting ? 1 : 0.6);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(output);
    if (position) {
      source.onended = () => output.disconnect();
    }
    source.start(now, 0, 0.12);
  }

  /** A tiny metallic tick; big shells ring lower. */
  playCasing(position: Position, size: number): void {
    const ctx = this.ensureContext();
    const output = ctx && this.createSpatialOutput(ctx, position, 1.5);
    if (!ctx || !output) {
      return;
    }
    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    oscillator.type = "triangle";
    oscillator.frequency.value = (4200 + Math.random() * 900) / Math.sqrt(size);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    oscillator.connect(gain);
    gain.connect(output);
    oscillator.onended = () => output.disconnect();
    oscillator.start(now);
    oscillator.stop(now + 0.08);
  }

  playHitConfirm(isHeadshot: boolean, isKill: boolean): void {
    if (isKill) {
      this.playMechanicalClick(520, 780, 0.09, 0.3);
      this.playMechanicalClick(1040, 1560, 0.22, 0.2);
    } else if (isHeadshot) {
      this.playMechanicalClick(2100, 1700, 0.12, 0.3);
    } else {
      this.playMechanicalClick(1250, 900, 0.045, 0.22);
    }
  }

  playHurt(): void {
    this.playMechanicalClick(170, 60, 0.14, 0.4);
  }

  playCountdownBeep(isFinal: boolean): void {
    this.playMechanicalClick(
      isFinal ? 880 : 440,
      isFinal ? 880 : 440,
      isFinal ? 0.35 : 0.1,
      0.2
    );
  }

  /** One mechanical sound; higher pitch for smaller guns. */
  playHandling(sound: HandlingSound, pitch: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }
    // Slight variation, so repeats do not sound copied.
    const rate = pitch * (0.97 + Math.random() * 0.06);
    for (const layer of HANDLING_SOUNDS[sound]) {
      this.playLayer(ctx, this.masterGain, layer, rate);
    }
  }

  playMenuSound(sound: MenuSound): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return;
    }
    for (const layer of MENU_SOUNDS[sound]) {
      this.playLayer(
        ctx,
        this.masterGain,
        layer,
        1,
        "at" in layer ? layer.at : 0
      );
    }
  }

  private playLayer(
    ctx: AudioContext,
    output: AudioNode,
    layer: SoundLayer,
    rate: number,
    delaySeconds = 0
  ): void {
    const now = ctx.currentTime + delaySeconds;
    const gain = ctx.createGain();
    gain.connect(output);

    if (layer.kind === "clip") {
      if (!this.reloadRecording) {
        this.playMechanicalClick(420 * rate, 200 * rate, 0.05, layer.gain * 0.35);
        return;
      }
      const { start, seconds } = RELOAD_CLIPS[layer.clip];
      const source = ctx.createBufferSource();
      source.buffer = this.reloadRecording.buffer;
      const playbackRate = layer.rate * rate;
      source.playbackRate.value = playbackRate;
      const length = seconds / playbackRate;
      gain.gain.setValueAtTime(layer.gain, now);
      gain.gain.setValueAtTime(layer.gain, now + length * 0.6);
      gain.gain.linearRampToValueAtTime(0, now + length);
      source.connect(gain);
      source.start(now, this.reloadRecording.start + start, seconds);
      return;
    }

    const end = now + layer.seconds;
    if (layer.kind === "noise") {
      const source = ctx.createBufferSource();
      source.buffer = this.getNoiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = layer.frequency * rate;
      filter.Q.value = layer.q;
      if (layer.attack > 0) {
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(layer.gain, now + layer.attack);
      } else {
        gain.gain.setValueAtTime(layer.gain, now);
      }
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      source.connect(filter);
      filter.connect(gain);
      source.start(now, Math.random() * 0.05, layer.seconds);
      return;
    }

    const oscillator = ctx.createOscillator();
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(layer.from * rate, now);
    oscillator.frequency.exponentialRampToValueAtTime(layer.to * rate, end);
    gain.gain.setValueAtTime(layer.gain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, end);
    oscillator.connect(gain);
    oscillator.start(now);
    oscillator.stop(end);
  }

  playEmptyClick(): void {
    this.playMechanicalClick(900, 350, 0.035, 0.16);
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.reloadRecording = null;
    this.buffers.clear();
    this.masterGain = null;
    if (this.context) {
      void this.context.close();
      this.context = null;
    }
  }

  private createSpatialOutput(
    ctx: AudioContext,
    position: Position,
    refDistance: number
  ): AudioNode | null {
    if (!this.masterGain) {
      return null;
    }
    const panner = ctx.createPanner();
    panner.panningModel = "HRTF";
    panner.distanceModel = "inverse";
    panner.refDistance = refDistance;
    panner.rolloffFactor = 1.4;
    panner.positionX.value = position.x;
    panner.positionY.value = position.y;
    panner.positionZ.value = position.z;
    panner.connect(this.masterGain);
    return panner;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer) {
      this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate / 4, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return this.noiseBuffer;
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
      this.masterGain.gain.value = this.volume;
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
            this.buffers.set(weaponId, toRecording(decoded));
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
            // Loud enough to skip the faint tick before the first clack.
            this.reloadRecording = toRecording(decoded, 0.4);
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
