import type { PlayerStateSnapshot } from "@combat-zone/shared";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AssetLoader } from "../engine/AssetLoader";
import { disposeObject3D } from "../engine/disposal";
import { RemotePlayer } from "./RemotePlayer";
import { DEFAULT_INTERPOLATION_DELAY_MS } from "./RemoteSnapshotBuffer";

export const REMOTE_CHARACTER_MODEL_URL = "/models/female/SciFi.gltf";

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
  private readonly interpolationDelayMs: number;
  private readonly players = new Map<string, RemotePlayer>();
  private readonly playerColors = new Map<string, number>();

  private sourceGltf: GLTF | null = null;
  private modelReady = false;
  private abortController: AbortController | null = null;
  private latestRemotePlayers: readonly PlayerStateSnapshot[] = [];
  private latestLocalSessionId: string | null = null;
  private nextColorIndex = 0;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    assetLoader: AssetLoader = new AssetLoader(),
    interpolationDelayMs: number = DEFAULT_INTERPOLATION_DELAY_MS
  ) {
    this.scene = scene;
    this.assetLoader = assetLoader;
    this.interpolationDelayMs = interpolationDelayMs;
  }

  async loadCharacterAsset(
    modelUrl: string = REMOTE_CHARACTER_MODEL_URL
  ): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    this.cancelPendingLoad();
    const controller = new AbortController();
    this.abortController = controller;

    try {
      const gltf = await this.assetLoader.loadGLTF(modelUrl, controller.signal);
      if (this.isDisposed || controller.signal.aborted) {
        disposeObject3D(gltf.scene);
        return;
      }
      this.sourceGltf = gltf;
    } catch (error) {
      if (
        this.isDisposed ||
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }
      const reason =
        error instanceof Error ? error.message : "Unknown loading error";
      console.warn(
        `[RemotePlayerManager] Failed to load ${modelUrl} (${reason}). Using fallback character mesh.`
      );
      this.sourceGltf = null;
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }

    if (!this.isDisposed) {
      this.modelReady = true;
      this.syncPlayers(this.latestRemotePlayers, this.latestLocalSessionId);
    }
  }

  syncPlayers(
    remotePlayers: readonly PlayerStateSnapshot[],
    localSessionId: string | null
  ): void {
    if (this.isDisposed) {
      return;
    }

    this.latestRemotePlayers = remotePlayers;
    this.latestLocalSessionId = localSessionId;

    if (!this.modelReady) {
      return;
    }

    const nowMs = performance.now();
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
          this.sourceGltf,
          this.interpolationDelayMs
        );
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

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }
    const nowMs = performance.now();
    for (const player of this.players.values()) {
      player.update(deltaSeconds, nowMs);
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
      interpolationDelayMs: this.interpolationDelayMs,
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

    if (this.sourceGltf) {
      disposeObject3D(this.sourceGltf.scene);
      this.sourceGltf = null;
    }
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
