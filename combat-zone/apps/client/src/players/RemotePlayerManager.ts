import { areTeammates, type PlayerStateSnapshot } from "@combat-zone/shared";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AssetLoader } from "../engine/AssetLoader";
import { disposeObject3D } from "../engine/disposal";
import { InterpolationDelay } from "./InterpolationDelay";
import { RemotePlayer } from "./RemotePlayer";
import { DEFAULT_INTERPOLATION_DELAY_MS } from "./RemoteSnapshotBuffer";
import { ViewTickClock } from "./ViewTickClock";
import { WORLD_WEAPON_MODELS } from "../weapons/weaponAppearance";

export const CHARACTER_MODEL_URLS = [
  "/models/characters/swat.glb",
  "/models/characters/scifi.glb",
  "/models/characters/spacesuit.glb",
  "/models/characters/punk.glb",
] as const;

export type FootstepListener = (
  position: THREE.Vector3,
  isSprinting: boolean
) => void;

export interface RemoteInterpolationDiagnostics {
  readonly remoteCount: number;
  readonly maxBufferSize: number;
  readonly interpolationDelayMs: number;
  readonly totalUnderflows: number;
  readonly maxSnapshotAgeMs: number;
  readonly totalSnaps: number;
}

const PLAYER_ACCENT_COLORS = [
  0x38bdf8,
  0xf97316,
  0x34d399,
  0xe879f9,
] as const;

export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private readonly assetLoader: AssetLoader;
  private readonly interpolationDelay: InterpolationDelay;
  private readonly players = new Map<string, RemotePlayer>();
  private readonly playerColors = new Map<string, number>();

  private characters: (GLTF | null)[] = [];
  private readonly weaponModels = new Map<string, THREE.Object3D>();
  private readonly viewClock: ViewTickClock;
  private onFootstep: FootstepListener | null = null;
  private modelReady = false;
  private abortController: AbortController | null = null;
  private latestRemotePlayers: readonly PlayerStateSnapshot[] = [];
  private latestLocalSessionId: string | null = null;
  private localTeam = 0;
  private nextColorIndex = 0;
  private fixedDelayMs: number | null = null;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    assetLoader: AssetLoader = new AssetLoader(),
    interpolationDelayMs: number = DEFAULT_INTERPOLATION_DELAY_MS
  ) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.interpolationDelay = new InterpolationDelay(interpolationDelayMs);
    this.viewClock = new ViewTickClock(interpolationDelayMs);
  }

  /** 0 while everyone plays for themselves. */
  setLocalTeam(team: number): void {
    this.localTeam = team;
  }

  setFootstepListener(listener: FootstepListener): void {
    this.onFootstep = listener;
  }

  /** For players without a connection to wait for. Null returns to normal. */
  setFixedDelay(delayMs: number | null): void {
    this.fixedDelayMs = delayMs;
  }

  /** Server tick of the enemies currently drawn on screen. */
  getViewTick(nowMs: number = performance.now()): number | null {
    return this.viewClock.sample(nowMs);
  }

  async loadAssets(): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    this.cancelPendingLoad();
    const controller = new AbortController();
    this.abortController = controller;

    const [characters] = await Promise.all([
      Promise.all(
        CHARACTER_MODEL_URLS.map((url) => this.tryLoad(url, controller.signal))
      ),
      Promise.all(
        Object.entries(WORLD_WEAPON_MODELS).map(async ([weaponId, url]) => {
          const gltf = await this.tryLoad(url, controller.signal);
          if (gltf) {
            this.weaponModels.set(weaponId, gltf.scene);
          }
        })
      ),
    ]);

    if (this.isDisposed || controller.signal.aborted) {
      for (const gltf of characters) {
        if (gltf) {
          disposeObject3D(gltf.scene);
        }
      }
      return;
    }

    this.abortController = null;
    this.characters = characters;
    this.modelReady = true;
    this.syncPlayers(this.latestRemotePlayers, this.latestLocalSessionId);
  }

  /** A character for the menus; the caller owns it. Null until models load. */
  createDisplayPlayer(key: string, characterId: number): RemotePlayer | null {
    if (!this.modelReady || this.isDisposed) {
      return null;
    }
    return new RemotePlayer(
      this.scene,
      key,
      PLAYER_ACCENT_COLORS[characterId % PLAYER_ACCENT_COLORS.length],
      this.characters[characterId % CHARACTER_MODEL_URLS.length] ?? null,
      this.weaponModels,
      this.interpolationDelay.currentMs
    );
  }

  private async tryLoad(
    url: string,
    signal: AbortSignal
  ): Promise<GLTF | null> {
    try {
      return await this.assetLoader.loadGLTF(url, signal);
    } catch (error) {
      if (!signal.aborted) {
        console.warn(`[RemotePlayerManager] Failed to load ${url}:`, error);
      }
      return null;
    }
  }

  syncPlayers(
    remotePlayers: readonly PlayerStateSnapshot[],
    localSessionId: string | null,
    serverTick: number | null = null,
    nowMs: number = performance.now()
  ): void {
    if (this.isDisposed) {
      return;
    }

    this.latestRemotePlayers = remotePlayers;
    this.latestLocalSessionId = localSessionId;

    if (!this.modelReady) {
      return;
    }

    if (serverTick !== null) {
      this.viewClock.push(serverTick, nowMs);
      this.interpolationDelay.push(serverTick, nowMs);
    }
    const activeIds = new Set<string>();
    for (const snapshot of remotePlayers) {
      if (localSessionId !== null && snapshot.sessionId === localSessionId) {
        continue;
      }
      activeIds.add(snapshot.sessionId);

      let player = this.players.get(snapshot.sessionId);
      if (!player) {
        const accentColor = this.getOrAssignColor(snapshot.sessionId);
        player = new RemotePlayer(
          this.scene,
          snapshot.sessionId,
          accentColor,
          this.characters[snapshot.characterId % CHARACTER_MODEL_URLS.length] ??
            null,
          this.weaponModels,
          this.interpolationDelay.currentMs
        );
        if (areTeammates(snapshot, { team: this.localTeam })) {
          player.markAsTeammate(snapshot.name);
        } else {
          player.markAsOpponent();
        }
        this.players.set(snapshot.sessionId, player);
      }

      player.applySnapshot(snapshot, nowMs);
    }

    for (const [sessionId, player] of this.players) {
      if (!activeIds.has(sessionId)) {
        player.dispose();
        this.players.delete(sessionId);
      }
    }
  }

  /** Kicks the shooter's gun and finds its muzzle; false if it is not drawn. */
  playShot(sessionId: string, muzzle: THREE.Vector3): boolean {
    return this.players.get(sessionId)?.playShot(muzzle) ?? false;
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }
    const nowMs = performance.now();
    this.interpolationDelay.update(deltaSeconds);
    const delayMs = this.fixedDelayMs ?? this.interpolationDelay.currentMs;
    this.viewClock.setDelay(delayMs);
    for (const player of this.players.values()) {
      player.setInterpolationDelay(delayMs);
      player.update(deltaSeconds, nowMs, this.onFootstep);
    }
  }

  getDiagnostics(
    nowMs: number = performance.now()
  ): RemoteInterpolationDiagnostics | null {
    if (this.players.size === 0) {
      return null;
    }

    let maxBufferSize = 0;
    let totalUnderflows = 0;
    let maxSnapshotAgeMs = 0;
    let totalSnaps = 0;

    for (const player of this.players.values()) {
      const diag = player.getDiagnostics(nowMs);
      if (diag.bufferSize > maxBufferSize) {
        maxBufferSize = diag.bufferSize;
      }
      totalUnderflows += diag.underflowCount;
      if (diag.snapshotAgeMs > maxSnapshotAgeMs) {
        maxSnapshotAgeMs = diag.snapshotAgeMs;
      }
      totalSnaps += diag.snapCount;
    }

    return {
      remoteCount: this.players.size,
      maxBufferSize,
      interpolationDelayMs: this.interpolationDelay.currentMs,
      totalUnderflows,
      maxSnapshotAgeMs,
      totalSnaps,
    };
  }

  getRemotePlayerCount(): number {
    return this.players.size;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.cancelPendingLoad();

    for (const player of this.players.values()) {
      player.dispose();
    }
    this.players.clear();
    this.playerColors.clear();
    this.latestRemotePlayers = [];

    for (const gltf of this.characters) {
      if (gltf) {
        disposeObject3D(gltf.scene);
      }
    }
    this.characters = [];
    for (const model of this.weaponModels.values()) {
      disposeObject3D(model);
    }
    this.weaponModels.clear();
    this.viewClock.clear();
  }

  private getOrAssignColor(sessionId: string): number {
    const existing = this.playerColors.get(sessionId);
    if (existing !== undefined) {
      return existing;
    }
    const color =
      PLAYER_ACCENT_COLORS[this.nextColorIndex % PLAYER_ACCENT_COLORS.length];
    this.nextColorIndex++;
    this.playerColors.set(sessionId, color);
    return color;
  }

  private cancelPendingLoad(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }
}
