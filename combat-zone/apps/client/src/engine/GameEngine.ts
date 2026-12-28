import { WEAPONS, type WeaponId } from "@combat-zone/game-config";
import type {
  MatchState,
  MovementInput,
  OwnerWeaponStateSnapshot,
  PlayerStateSnapshot,
  WeaponFireRequest,
  WeaponShotEvent,
} from "@combat-zone/shared";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ArenaColliders } from "../physics/ArenaColliders";
import {
  PHYSICS_FIXED_TIMESTEP,
  PhysicsWorld,
} from "../physics/PhysicsWorld";
import {
  DEFAULT_CAMERA_FOV,
  FirstPersonCamera,
} from "../player/FirstPersonCamera";
import { InputManager } from "../player/InputManager";
import {
  PlayerController,
  type PlayerTelemetry,
} from "../player/PlayerController";
import {
  PredictionReconciler,
  type PredictionDiagnostics,
} from "../player/PredictionReconciler";
import {
  PlayerLifecycle,
  type PlayerLifecycleSnapshot,
} from "../player/PlayerLifecycle";
import { CombatEventTracker } from "../players/combatEventUtils";
import {
  RemotePlayerManager,
  type RemoteInterpolationDiagnostics,
} from "../players/RemotePlayerManager";
import { WeaponAudioManager } from "../audio/WeaponAudioManager";
import { TargetEffectsManager } from "../targets/TargetEffectsManager";
import {
  TrainingTargetManager,
  type TargetAimInfo,
} from "../targets/TrainingTargetManager";
import { WeaponEffectsManager } from "../weapons/WeaponEffectsManager";
import {
  WeaponManager,
  type WeaponManagerSnapshot,
  type WeaponSnapshot,
} from "../weapons/WeaponManager";
import { WeaponShooter } from "../weapons/WeaponShooter";
import {
  WEAPON_OBSTRUCTION_DISTANCE,
  WeaponViewModelManager,
} from "../weapons/WeaponViewModelManager";
import { createCamera } from "./createCamera";
import { createRenderer } from "./createRenderer";
import { createScene } from "./createScene";
import {
  DEFAULT_ARENA_MODEL_URL,
  EnvironmentManager,
  type EnvironmentStatus,
  type SpawnPoint,
} from "./EnvironmentManager";
import { setupLighting } from "./setupLighting";

export type CameraPreset = "overview" | "north" | "east" | "top";
export type CameraMode = "fps" | "orbit";

const CAMERA_PRESETS: Record<
  CameraPreset,
  { position: [number, number, number]; target: [number, number, number] }
> = {
  overview: { position: [22, 16, 22], target: [0, 1.5, 0] },
  north: { position: [0, 10, -24], target: [0, 1.5, 0] },
  east: { position: [26, 9, 0], target: [0, 1.5, 0] },
  top: { position: [0, 36, 0.01], target: [0, 0, 0] },
};

export interface GameEngineOptions {
  modelUrl?: string;
  onEnvironmentStatus?: (status: EnvironmentStatus) => void;
  onPointerLockChange?: (locked: boolean) => void;
  onSpawnPointsLoaded?: (spawns: readonly string[]) => void;
  onTelemetry?: (telemetry: PlayerTelemetry) => void;
  onWeaponChange?: (snapshot: WeaponManagerSnapshot) => void;
  onHitFeedback?: (hitCount: number) => void;
  onAimChange?: (isAiming: boolean, isSniperScope: boolean) => void;
  onTargetAimChange?: (target: TargetAimInfo | null) => void;
  onPlayerLifecycleChange?: (snapshot: PlayerLifecycleSnapshot) => void;
  onMovementInput?: (input: MovementInput) => void;
  onWeaponSwitchRequest?: (weaponId: WeaponId) => void;
  onWeaponReloadRequest?: () => void;
  onWeaponFireRequest?: (request: WeaponFireRequest) => void;
  onPredictionDiagnostics?: (diagnostics: PredictionDiagnostics | null) => void;
  onRemoteDiagnostics?: (
    diagnostics: RemoteInterpolationDiagnostics | null
  ) => void;
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly environmentManager: EnvironmentManager;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;
  private readonly resizeObserver: ResizeObserver;
  private readonly options: GameEngineOptions;

  private physicsWorld: PhysicsWorld | null = null;
  private arenaColliders: ArenaColliders | null = null;
  private inputManager: InputManager | null = null;
  private fpsCamera: FirstPersonCamera | null = null;
  private playerController: PlayerController | null = null;
  private readonly weaponManager = new WeaponManager();
  private readonly weaponViewModels: WeaponViewModelManager;
  private readonly weaponShooter = new WeaponShooter();
  private readonly weaponEffects: WeaponEffectsManager;
  private readonly weaponAudio = new WeaponAudioManager();
  private readonly playerLifecycle: PlayerLifecycle;
  private readonly predictionReconciler = new PredictionReconciler();
  private readonly combatEvents = new CombatEventTracker();
  private readonly remotePlayers: RemotePlayerManager;
  private targetManager: TrainingTargetManager | null = null;
  private targetEffects: TargetEffectsManager | null = null;
  private readonly rayDirection = new THREE.Vector3();
  private readonly muzzleOrigin = new THREE.Vector3();
  private readonly remoteOrigin = new THREE.Vector3();
  private readonly remoteMuzzlePos = new THREE.Vector3();
  private spawnPoints: SpawnPoint[] = [];

  private cameraMode: CameraMode = "fps";
  private animationFrameId: number | null = null;
  private lastFrameTimeMs = 0;
  private lastTelemetryTimeMs = 0;
  private lastReloadHudTimeMs = 0;
  private lastIsAiming = false;
  private lastIsSniperScope = false;
  private lastAimedTargetKey = "";
  private movementSequence = 0;
  private wasInputActive = false;
  private isMultiplayerConnected = false;
  private matchState: MatchState = "WAITING";
  private latestLocalServerState: PlayerStateSnapshot | null = null;
  private serverLocalAlive = true;
  private latestOwnerWeaponState: OwnerWeaponStateSnapshot | null = null;
  private localSessionId: string | null = null;
  private shotSequence = 0;
  private lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
  private isDisposed = false;

  constructor(canvas: HTMLCanvasElement, options: GameEngineOptions = {}) {
    this.canvas = canvas;
    this.options = options;

    this.scene = createScene();
    const initialWidth = canvas.clientWidth || window.innerWidth;
    const initialHeight = canvas.clientHeight || window.innerHeight;
    this.camera = createCamera(initialWidth / Math.max(initialHeight, 1));
    this.scene.add(this.camera);
    this.renderer = createRenderer(canvas);
    this.weaponViewModels = new WeaponViewModelManager(this.camera);
    this.weaponEffects = new WeaponEffectsManager(this.scene);
    this.remotePlayers = new RemotePlayerManager(this.scene);
    this.playerLifecycle = new PlayerLifecycle({
      onStateChange: (snapshot) => {
        this.options.onPlayerLifecycleChange?.(snapshot);
      },
      onDeath: () => {
        this.weaponAudio.stopReload();
        this.weaponViewModels.setVisible(false);
        this.weaponManager.getEquippedWeapon()?.cancelReload();
        this.lastIsAiming = false;
        this.lastIsSniperScope = false;
        this.lastAimedTargetKey = "";
        this.options.onAimChange?.(false, false);
        this.options.onTargetAimChange?.(null);
        this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
      },
      onRespawn: () => {
        if (this.spawnPoints.length > 0) {
          const spawnIndex = Math.floor(
            Math.random() * this.spawnPoints.length
          );
          this.respawnAtIndex(spawnIndex);
        }
        this.weaponViewModels.setVisible(this.cameraMode === "fps");
      },
    });

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnvironment = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnvironment, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.55;
    roomEnvironment.dispose();
    pmremGenerator.dispose();

    setupLighting(this.scene);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 60;
    this.controls.target.set(0, 1.5, 0);
    this.controls.enabled = false;
    this.controls.update();

    this.environmentManager = new EnvironmentManager(this.scene);

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this.canvas);
    window.addEventListener("resize", this.handleResize);
  }

  async start(): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    this.startLoop();
    this.weaponAudio.preload();

    const modelUrl = this.options.modelUrl ?? DEFAULT_ARENA_MODEL_URL;
    this.options.onEnvironmentStatus?.({
      source: "loading",
      modelUrl,
      message: `Loading ${modelUrl}...`,
    });

    const initialWeaponId =
      this.weaponManager.getEquippedWeapon()?.definition.id ?? null;

    const [envStatus, physicsWorld] = await Promise.all([
      this.environmentManager.loadEnvironment(modelUrl),
      PhysicsWorld.create(),
      this.weaponViewModels.loadWeapons(initialWeaponId),
      this.remotePlayers.loadCharacterAsset(),
    ]);

    if (this.isDisposed) {
      physicsWorld.dispose();
      return;
    }

    this.options.onEnvironmentStatus?.(envStatus);
    this.renderer.shadowMap.needsUpdate = true;
    this.physicsWorld = physicsWorld;

    const colliderMeshes = this.environmentManager.getColliderMeshes();
    this.arenaColliders = new ArenaColliders(physicsWorld);
    this.arenaColliders.buildFromMeshes(colliderMeshes);

    this.targetManager = new TrainingTargetManager(this.scene, physicsWorld);
    this.targetEffects = new TargetEffectsManager(this.scene);

    this.fpsCamera = new FirstPersonCamera(this.camera);
    this.inputManager = new InputManager(this.canvas, (locked) => {
      this.options.onPointerLockChange?.(locked);
    });
    this.playerController = new PlayerController(physicsWorld, this.fpsCamera);

    this.spawnPoints = this.environmentManager.getSpawnPoints();
    this.options.onSpawnPointsLoaded?.(this.spawnPoints.map((s) => s.name));

    if (this.spawnPoints.length > 0) {
      const initialSpawn = this.spawnPoints[0];
      this.playerController.spawnAt(
        initialSpawn.position,
        initialSpawn.quaternion
      );
    }

    if (this.isMultiplayerConnected && this.latestLocalServerState) {
      this.syncLocalPlayerState(
        this.latestLocalServerState,
        true,
        this.matchState
      );
    }
    if (this.isMultiplayerConnected && this.latestOwnerWeaponState) {
      this.syncOwnerWeaponState(this.latestOwnerWeaponState, true);
    }

    this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
    this.options.onPlayerLifecycleChange?.(this.playerLifecycle.getSnapshot());
  }

  setCameraMode(mode: CameraMode): void {
    if (this.isDisposed || this.cameraMode === mode) {
      return;
    }
    this.cameraMode = mode;

    if (mode === "orbit") {
      this.inputManager?.exitPointerLock();
      this.weaponViewModels.setVisible(false);
      this.controls.enabled = true;
      this.setCameraPreset("overview");
    } else {
      this.controls.enabled = false;
      this.weaponViewModels.setVisible(true);
      this.playerController?.syncCamera();
    }
  }

  requestPointerLock(): void {
    if (this.isDisposed || this.cameraMode !== "fps") {
      return;
    }
    this.inputManager?.requestPointerLock();
  }

  setMouseSensitivity(sensitivity: number): void {
    this.fpsCamera?.setSensitivity(sensitivity);
  }

  switchWeaponSlot(slot: number): boolean {
    if (this.isDisposed) {
      return false;
    }

    if (this.isMultiplayerConnected && this.matchState === "IN_PROGRESS") {
      if (!this.serverLocalAlive) {
        return false;
      }
      const targetId = this.weaponManager.getWeaponIdBySlot(slot);
      if (!targetId) {
        return false;
      }
      const currentId = this.weaponManager.getEquippedWeapon()?.definition.id;
      if (targetId === currentId) {
        return false;
      }
      this.options.onWeaponSwitchRequest?.(targetId);
      return true;
    }

    const changed = this.weaponManager.switchWeaponBySlot(slot);
    if (changed) {
      this.weaponAudio.stopReload();
      const equippedId =
        this.weaponManager.getEquippedWeapon()?.definition.id ?? null;
      this.weaponViewModels.setEquippedWeapon(equippedId);
      this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
    }
    return changed;
  }

  syncOwnerWeaponState(
    weaponState: OwnerWeaponStateSnapshot | null,
    isConnected: boolean
  ): void {
    if (this.isDisposed) {
      return;
    }

    if (!isConnected) {
      this.latestOwnerWeaponState = null;
      return;
    }

    if (!weaponState) {
      return;
    }

    const prevWeapon = this.weaponManager.getEquippedWeapon();
    const prevEquippedId = prevWeapon?.definition.id ?? null;
    const prevReloading = prevWeapon?.isReloading ?? false;
    const prevAmmo = prevWeapon?.ammoInMagazine ?? 0;

    this.latestOwnerWeaponState = weaponState;
    const equippedChanged =
      this.weaponManager.applyAuthoritativeState(weaponState);

    const nextWeapon = this.weaponManager.getEquippedWeapon();
    if (equippedChanged || prevEquippedId !== weaponState.equippedWeaponId) {
      this.weaponAudio.stopReload();
      this.weaponViewModels.setEquippedWeapon(weaponState.equippedWeaponId);
    } else if (!prevReloading && weaponState.isReloading) {
      this.weaponAudio.playReloadStart();
    } else if (prevReloading && !weaponState.isReloading) {
      if ((nextWeapon?.ammoInMagazine ?? 0) > prevAmmo) {
        this.weaponAudio.playReloadComplete();
      } else {
        this.weaponAudio.stopReload();
      }
    }

    this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
  }

  getEquippedWeapon(): WeaponSnapshot | null {
    return this.weaponManager.getEquippedWeapon()?.toSnapshot() ?? null;
  }

  applyDevDamage(amount: number): void {
    if (!import.meta.env.DEV || this.isDisposed) {
      return;
    }
    this.playerLifecycle.applyDamage(amount);
  }

  syncRemotePlayers(
    remotePlayers: readonly PlayerStateSnapshot[],
    localSessionId: string | null
  ): void {
    if (this.isDisposed) {
      return;
    }
    this.localSessionId = localSessionId;
    this.remotePlayers.syncPlayers(remotePlayers, localSessionId);
  }

  handleRemoteShotEvent(event: WeaponShotEvent): void {
    if (this.isDisposed) {
      return;
    }
    if (this.isMultiplayerConnected && this.matchState !== "IN_PROGRESS") {
      return;
    }
    if (!this.combatEvents.shouldProcessShot(event, this.localSessionId)) {
      return;
    }

    this.remoteOrigin.set(event.originX, event.originY, event.originZ);
    this.remoteMuzzlePos.set(
      event.originX + event.dirX * 0.45,
      event.originY + event.dirY * 0.45,
      event.originZ + event.dirZ * 0.45
    );
    this.weaponEffects.spawnMuzzleFlash(this.remoteMuzzlePos);

    if (event.hits.length > 0) {
      for (const hit of event.hits) {
        const endPoint = {
          x: hit.positionX,
          y: hit.positionY,
          z: hit.positionZ,
        };
        this.weaponEffects.spawnTracer(this.remoteOrigin, endPoint);
        if (hit.hitType === "environment") {
          this.weaponEffects.spawnImpact({
            distance: hit.distance,
            colliderHandle: -1,
            point: endPoint,
            normal: {
              x: hit.normalX,
              y: hit.normalY,
              z: hit.normalZ,
            },
          });
        }
      }
      return;
    }

    if (!this.physicsWorld) {
      return;
    }
    const direction = {
      x: event.dirX,
      y: event.dirY,
      z: event.dirZ,
    };
    const def = WEAPONS[event.weaponId];
    const maxRange = def ? def.maxRange : 120;
    const localHit = this.physicsWorld.castRayWithNormal(
      this.remoteOrigin,
      direction,
      maxRange
    );
    const endPoint = localHit
      ? localHit.point
      : {
          x: this.remoteOrigin.x + direction.x * maxRange,
          y: this.remoteOrigin.y + direction.y * maxRange,
          z: this.remoteOrigin.z + direction.z * maxRange,
        };
    this.weaponEffects.spawnTracer(this.remoteOrigin, endPoint);
    if (localHit) {
      this.weaponEffects.spawnImpact(localHit);
    }
  }

  syncLocalPlayerState(
    localPlayer: PlayerStateSnapshot | null,
    isConnected: boolean,
    matchState: MatchState = "WAITING"
  ): void {
    if (this.isDisposed) {
      return;
    }

    if (!isConnected) {
      if (this.isMultiplayerConnected) {
        this.isMultiplayerConnected = false;
        this.matchState = "WAITING";
        this.latestLocalServerState = null;
        this.serverLocalAlive = true;
        this.latestOwnerWeaponState = null;
        this.localSessionId = null;
        this.movementSequence = 0;
        this.shotSequence = 0;
        this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
        this.combatEvents.reset();
        this.weaponEffects.clearTemporaryEffects();
        this.predictionReconciler.reset();
        this.playerController?.clearVisualCorrection();
        this.options.onPredictionDiagnostics?.(null);
      }
      return;
    }

    const prevMatchState = this.matchState;
    this.isMultiplayerConnected = true;
    this.matchState = matchState;
    this.latestLocalServerState = localPlayer;

    if (!localPlayer || !this.playerController) {
      return;
    }

    if (prevMatchState === "FINISHED" && matchState === "WAITING") {
      this.predictionReconciler.reset();
      this.movementSequence = 0;
      this.shotSequence = 0;
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.weaponAudio.stopReload();
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
      this.playerController.clearVisualCorrection();
    }

    if (prevMatchState !== "IN_PROGRESS" && matchState === "IN_PROGRESS") {
      this.predictionReconciler.reset();
      this.movementSequence = 0;
      this.shotSequence = 0;
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
    }

    const wasAlive = this.serverLocalAlive;
    this.serverLocalAlive = localPlayer.isAlive;
    if (wasAlive && !localPlayer.isAlive) {
      this.weaponAudio.stopReload();
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
    } else if (!wasAlive && localPlayer.isAlive) {
      this.shotSequence = 0;
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.weaponAudio.stopReload();
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
      this.movementSequence = 0;
    }

    if (matchState === "IN_PROGRESS") {
      this.predictionReconciler.reconcile(
        localPlayer,
        this.playerController,
        PHYSICS_FIXED_TIMESTEP
      );
      this.playerController.syncCamera();
    }
  }

  respawnAtIndex(index: number): void {
    if (
      this.isDisposed ||
      !this.playerController ||
      this.spawnPoints.length === 0
    ) {
      return;
    }
    const clampedIndex = Math.max(
      0,
      Math.min(index, this.spawnPoints.length - 1)
    );
    const spawn = this.spawnPoints[clampedIndex];
    this.playerController.spawnAt(spawn.position, spawn.quaternion);
  }

  setCameraPreset(preset: CameraPreset): void {
    if (this.isDisposed || this.cameraMode !== "orbit") {
      return;
    }
    const { position, target } = CAMERA_PRESETS[preset];
    this.camera.position.set(...position);
    this.controls.target.set(...target);
    this.controls.update();
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;

    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    window.removeEventListener("resize", this.handleResize);
    this.resizeObserver.disconnect();

    this.inputManager?.dispose();
    this.inputManager = null;

    this.playerController?.dispose();
    this.playerController = null;

    this.arenaColliders?.clear();
    this.arenaColliders = null;

    this.physicsWorld?.dispose();
    this.physicsWorld = null;

    this.playerLifecycle.dispose();
    this.predictionReconciler.reset();
    this.remotePlayers.dispose();

    this.targetEffects?.dispose();
    this.targetEffects = null;

    this.targetManager?.dispose();
    this.targetManager = null;

    this.weaponAudio.dispose();
    this.weaponEffects.dispose();
    this.weaponViewModels.dispose();
    this.scene.remove(this.camera);
    this.controls.dispose();
    this.environmentManager.dispose();
    this.envRenderTarget.dispose();
    this.renderer.dispose();
  }

  private readonly handleResize = (): void => {
    if (this.isDisposed) {
      return;
    }
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) {
      return;
    }

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(width, height, false);
  };

  private startLoop(): void {
    this.lastFrameTimeMs = performance.now();

    const tick = (nowMs: number): void => {
      if (this.isDisposed) {
        return;
      }

      const deltaSeconds = (nowMs - this.lastFrameTimeMs) / 1000;
      this.lastFrameTimeMs = nowMs;

      if (
        this.cameraMode === "fps" &&
        this.physicsWorld &&
        this.playerController &&
        this.inputManager &&
        this.fpsCamera
      ) {
        this.playerLifecycle.update(deltaSeconds);

        const isAlive =
          this.playerLifecycle.isAlive() &&
          (!this.isMultiplayerConnected || this.serverLocalAlive);

        if (!isAlive) {
          if (this.wasInputActive) {
            this.wasInputActive = false;
            const { yaw, pitch } = this.fpsCamera.getOrientation();
            const stopInput: MovementInput = {
              sequence: this.movementSequence++,
              forward: 0,
              right: 0,
              yaw,
              pitch,
              isSprinting: false,
              isCrouching: false,
              jump: false,
            };
            if (this.isMultiplayerConnected) {
              this.predictionReconciler.recordSentInput(stopInput);
            }
            this.options.onMovementInput?.(stopInput);
          }
          this.inputManager.consumeWeaponSlotRequest();
          this.inputManager.consumeWeaponInput();
          this.inputManager.consumeMouseDelta();
          this.fpsCamera.updateRecoil(deltaSeconds);
          this.fpsCamera.updateZoom(DEFAULT_CAMERA_FOV, deltaSeconds);
          this.playerController.applyVisualSmoothing(deltaSeconds);
          this.playerController.syncCamera();
          this.weaponEffects.update(deltaSeconds);
          this.targetManager?.update(deltaSeconds);
          this.targetEffects?.update(deltaSeconds);
          this.remotePlayers.update(deltaSeconds);
          this.renderer.render(this.scene, this.camera);
          this.animationFrameId = requestAnimationFrame(tick);
          return;
        }

        const slotRequest = this.inputManager.consumeWeaponSlotRequest();
        if (slotRequest !== null) {
          this.switchWeaponSlot(slotRequest);
        }

        const weaponInput = this.inputManager.consumeWeaponInput();
        if (this.isMultiplayerConnected && this.matchState === "IN_PROGRESS") {
          if (weaponInput.reloadRequested) {
            this.options.onWeaponReloadRequest?.();
          }
          const equippedMp = this.weaponManager.getEquippedWeapon();
          if (equippedMp?.isReloading) {
            this.weaponManager.updateReloadProgressOnly(deltaSeconds);
            if (nowMs - this.lastReloadHudTimeMs >= 66) {
              this.lastReloadHudTimeMs = nowMs;
              this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
            }
          }
        } else {
          if (weaponInput.reloadRequested && this.weaponManager.startReload()) {
            this.lastReloadHudTimeMs = nowMs;
            this.weaponAudio.playReloadStart();
            this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
          }

          const reloadFinished = this.weaponManager.update(deltaSeconds);
          const equippedBefore = this.weaponManager.getEquippedWeapon();
          if (reloadFinished) {
            this.weaponAudio.playReloadComplete();
            this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
          } else if (
            equippedBefore?.isReloading &&
            nowMs - this.lastReloadHudTimeMs >= 66
          ) {
            this.lastReloadHudTimeMs = nowMs;
            this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
          }
        }

        const equipped = this.weaponManager.getEquippedWeapon();
        const isAiming =
          weaponInput.aimHeld &&
          !(equipped?.isReloading ?? false) &&
          !this.weaponViewModels.isSwitching();
        const isSniperScope =
          isAiming && equipped?.definition.id === "rail_sniper";

        if (
          isAiming !== this.lastIsAiming ||
          isSniperScope !== this.lastIsSniperScope
        ) {
          this.lastIsAiming = isAiming;
          this.lastIsSniperScope = isSniperScope;
          this.options.onAimChange?.(isAiming, isSniperScope);
        }

        const targetFov =
          isAiming && equipped
            ? equipped.definition.adsFov
            : DEFAULT_CAMERA_FOV;
        this.fpsCamera.updateZoom(targetFov, deltaSeconds);

        let firedWeapon = null;
        if (this.isMultiplayerConnected) {
          if (
            equipped &&
            !equipped.isReloading &&
            equipped.ammoInMagazine > 0
          ) {
            const wantsToFire =
              equipped.definition.fireMode === "auto"
                ? weaponInput.fireHeld
                : weaponInput.fireJustPressed;
            const cooldownMs = 60_000 / equipped.definition.rpm;
            if (
              wantsToFire &&
              nowMs - this.lastMultiplayerFireAtMs >= cooldownMs
            ) {
              this.lastMultiplayerFireAtMs = nowMs;
              if (this.matchState === "IN_PROGRESS") {
                const { yaw, pitch } = this.fpsCamera.getOrientation();
                this.options.onWeaponFireRequest?.({
                  shotSequence: this.shotSequence++,
                  yaw,
                  pitch,
                  isNewTriggerPress: weaponInput.fireJustPressed,
                });
              }
              firedWeapon = equipped;
            }
          }
        } else {
          firedWeapon = this.weaponManager.tryFire(
            nowMs,
            weaponInput.fireHeld,
            weaponInput.fireJustPressed
          );
        }
        if (firedWeapon) {
          const def = firedWeapon.definition;
          this.weaponAudio.playFire(def.id);
          const shots = this.weaponShooter.fireHitscan(
            this.camera,
            this.physicsWorld,
            def,
            this.playerController.getCollider(),
            isAiming,
            this.playerController.getMovementSpreadPenalty()
          );

          this.weaponViewModels.getMuzzleWorldPosition(this.muzzleOrigin);
          let hitCount = 0;
          for (const shot of shots) {
            this.weaponEffects.spawnTracer(this.muzzleOrigin, shot.endPoint);
            if (shot.hit) {
              this.weaponEffects.spawnImpact(shot.hit);
              hitCount++;
            }
          }

          if (!this.isMultiplayerConnected && this.targetManager && this.targetEffects) {
            const outcomes = this.targetManager.processShotHits(
              shots,
              def.damage
            );
            for (const outcome of outcomes) {
              this.targetEffects.spawnDamagePopup(
                outcome.worldCenter,
                outcome.result.applied,
                outcome.result.destroyed
              );
              if (outcome.result.destroyed) {
                this.targetEffects.spawnDestructionBurst(outcome.worldCenter);
              }
            }
          }

          const adsRecoilScale = isAiming ? 0.6 : 1.0;
          const crouchRecoilScale = this.playerController.getIsCrouching()
            ? 0.65
            : 1.0;
          const effectiveRecoil =
            def.recoilPitch * adsRecoilScale * crouchRecoilScale;

          this.fpsCamera.applyRecoil(
            effectiveRecoil,
            (Math.random() - 0.5) * effectiveRecoil * 0.4
          );
          this.weaponViewModels.triggerFireFeedback(effectiveRecoil);

          if (!this.isMultiplayerConnected && hitCount > 0) {
            this.options.onHitFeedback?.(hitCount);
          }
          this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
        } else if (
          weaponInput.fireJustPressed &&
          equipped &&
          equipped.ammoInMagazine === 0 &&
          !equipped.isReloading
        ) {
          this.weaponAudio.playEmptyClick();
        }

        const mouseDelta = this.inputManager.consumeMouseDelta();
        this.fpsCamera.applyMouseDelta(mouseDelta.x, mouseDelta.y);
        this.fpsCamera.updateRecoil(deltaSeconds);

        const controller = this.playerController;
        const inputState = this.inputManager.getMovementInput();
        const isInputActive = this.inputManager.isPointerLocked();
        const camera = this.fpsCamera;

        this.physicsWorld.step(deltaSeconds, (fixedDt) => {
          controller.fixedUpdate(fixedDt, inputState);
          if (
            isInputActive &&
            (!this.isMultiplayerConnected || this.matchState === "IN_PROGRESS")
          ) {
            const { yaw, pitch } = camera.getOrientation();
            const movementInput: MovementInput = {
              sequence: this.movementSequence++,
              forward: inputState.forward,
              right: inputState.strafe,
              yaw,
              pitch,
              isSprinting: inputState.sprint,
              isCrouching: inputState.crouch,
              jump: inputState.jump,
            };
            if (this.isMultiplayerConnected) {
              this.predictionReconciler.recordSentInput(movementInput);
            }
            this.options.onMovementInput?.(movementInput);
          }
        });

        if (isInputActive) {
          this.wasInputActive = true;
        } else if (this.wasInputActive) {
          this.wasInputActive = false;
          const { yaw, pitch } = camera.getOrientation();
          const stopInput: MovementInput = {
            sequence: this.movementSequence++,
            forward: 0,
            right: 0,
            yaw,
            pitch,
            isSprinting: false,
            isCrouching: false,
            jump: false,
          };
          if (this.isMultiplayerConnected) {
            this.predictionReconciler.recordSentInput(stopInput);
          }
          this.options.onMovementInput?.(stopInput);
        }
        controller.applyVisualSmoothing(deltaSeconds);
        controller.syncCamera();

        this.camera.getWorldDirection(this.rayDirection);
        const forwardHit = this.physicsWorld.castRayWithNormal(
          this.camera.position,
          this.rayDirection,
          120,
          controller.getCollider()
        );
        const obstacleDistance =
          forwardHit && forwardHit.distance <= WEAPON_OBSTRUCTION_DISTANCE
            ? forwardHit.distance
            : null;

        const aimedTarget = this.targetManager
          ? this.targetManager.getAimedTargetInfo(
              forwardHit ? forwardHit.colliderHandle : null
            )
          : null;
        const aimKey = aimedTarget
          ? `${aimedTarget.id}:${aimedTarget.currentHealth}`
          : "";
        if (aimKey !== this.lastAimedTargetKey) {
          this.lastAimedTargetKey = aimKey;
          this.options.onTargetAimChange?.(aimedTarget);
        }

        const activeReloadProgress =
          equipped && equipped.isReloading
            ? equipped.toSnapshot().reloadProgress
            : null;
        this.weaponViewModels.updateObstruction(
          obstacleDistance,
          deltaSeconds,
          isAiming,
          activeReloadProgress
        );
        this.weaponEffects.update(deltaSeconds);
        this.targetManager?.update(deltaSeconds);
        this.targetEffects?.update(deltaSeconds);
        this.remotePlayers.update(deltaSeconds);

        if (nowMs - this.lastTelemetryTimeMs >= 200) {
          this.lastTelemetryTimeMs = nowMs;
          this.options.onTelemetry?.(controller.getTelemetry());
          if (import.meta.env.DEV && this.options.onPredictionDiagnostics) {
            this.options.onPredictionDiagnostics(
              this.isMultiplayerConnected
                ? this.predictionReconciler.getDiagnostics()
                : null
            );
          }
          if (import.meta.env.DEV && this.options.onRemoteDiagnostics) {
            this.options.onRemoteDiagnostics(
              this.remotePlayers.getDiagnostics()
            );
          }
        }
      } else {
        this.remotePlayers.update(deltaSeconds);
        this.controls.update();
      }

      this.renderer.render(this.scene, this.camera);
      this.animationFrameId = requestAnimationFrame(tick);
    };

    this.animationFrameId = requestAnimationFrame(tick);
  }
}
