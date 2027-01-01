import {
  WEAPONS,
  WEAPON_LIST,
  getRecoilKick,
  ShotAccuracy,
  type WeaponDefinition,
  type WeaponId,
  ARENAS,
  DEFAULT_ARENA_ID,
  type ArenaId,
} from "@combat-zone/game-config";
import type {
  MatchState,
  MovementInput,
  OwnerWeaponStateSnapshot,
  PlayerDamagedEvent,
  PlayerEliminatedEvent,
  PlayerStateSnapshot,
  ShotHitConfirmedEvent,
  WeaponFireRequest,
  WeaponShotEvent,
} from "@combat-zone/shared";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ArenaColliders } from "../physics/ArenaColliders";
import { drawArenaMap } from "./arenaMap";
import type { ViewPose } from "../players/FireTracker";
import {
  PHYSICS_FIXED_TIMESTEP,
  PhysicsWorld,
} from "../physics/PhysicsWorld";
import {
  FirstPersonCamera,
} from "../player/FirstPersonCamera";
import { gyroSensor } from "../player/gyroSensor";
import {
  InputManager,
  type MovementInputState,
  type TouchInput,
  type WeaponSlotRequest,
} from "../player/InputManager";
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
import { ArenaPaths } from "../practice/ArenaPaths";
import {
  BotMatch,
  PRACTICE_PLAYER_ID,
  type PlayerHit,
} from "../practice/BotMatch";
import type { BotLevel } from "../practice/botSkill";
import { TargetEffectsManager } from "../targets/TargetEffectsManager";
import {
  ARENA_TARGETS,
  TrainingTargetManager,
  type TargetAimInfo,
} from "../targets/TrainingTargetManager";
import { WeaponEffectsManager } from "../weapons/WeaponEffectsManager";
import {
  WeaponManager,
  type WeaponManagerSnapshot,
  type WeaponSnapshot,
} from "../weapons/WeaponManager";
import { WeaponShooter, type PelletShotResult } from "../weapons/WeaponShooter";
import {
  WEAPON_OBSTRUCTION_DISTANCE,
  WeaponViewModelManager,
} from "../weapons/WeaponViewModelManager";
import { WEAPON_CASINGS } from "../weapons/weaponAppearance";
import { WeaponSoundCues } from "../weapons/weaponSoundCues";
import { createCamera } from "./createCamera";
import { createRenderer } from "./createRenderer";
import { ARENA_THEMES } from "./arenaThemes";
import { createScene } from "./createScene";
import { FrameRenderer } from "./FrameRenderer";
import { MenuStage, type StageLabel, type StageView } from "./MenuStage";
import { NightSky } from "./NightSky";
import type { MenuSound } from "../audio/menuSounds";
import type { GameSettings, GyroSettings } from "../settings";
import {
  arenaModelUrl,
  EnvironmentManager,
  type EnvironmentStatus,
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

/** One physics step: bots are drawn between the latest two. */
const BOT_DELAY_MS = 17;

const STANDING_STILL: MovementInputState = {
  forward: 0,
  strafe: 0,
  sprint: false,
  crouch: false,
  jump: false,
  peek: 0,
};

interface SpawnPoint {
  readonly name: string;
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
}

function spawnPointsOf(arena: ArenaId): SpawnPoint[] {
  return ARENAS[arena].spawns.map(({ id, x, y, z, yaw }) => ({
    name: id,
    position: new THREE.Vector3(x, y, z),
    quaternion: new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      yaw
    ),
  }));
}

export interface GameEngineOptions {
  arena?: ArenaId;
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
  /** Practice bots report what the server would in a match. */
  onBotShot?: (event: WeaponShotEvent) => void;
  onBotHitPlayer?: (event: PlayerDamagedEvent) => void;
  onPlayerHitBot?: (event: ShotHitConfirmedEvent) => void;
  onBotElimination?: (event: PlayerEliminatedEvent) => void;
  onPredictionDiagnostics?: (diagnostics: PredictionDiagnostics | null) => void;
  onRemoteDiagnostics?: (
    diagnostics: RemoteInterpolationDiagnostics | null
  ) => void;
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly frameRenderer: FrameRenderer;
  private readonly nightSky: NightSky;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly environmentManager: EnvironmentManager;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;
  private readonly resizeObserver: ResizeObserver;
  private readonly options: GameEngineOptions;

  private physicsWorld: PhysicsWorld | null = null;
  private arenaColliders: ArenaColliders | null = null;
  private arenaMap: HTMLCanvasElement | null = null;
  private readonly viewAngles = new THREE.Euler();
  private inputManager: InputManager | null = null;
  private fpsCamera: FirstPersonCamera | null = null;
  private playerController: PlayerController | null = null;
  private readonly weaponManager = new WeaponManager();
  private readonly weaponViewModels: WeaponViewModelManager;
  private readonly weaponShooter = new WeaponShooter();
  private readonly weaponEffects: WeaponEffectsManager;
  private readonly weaponAudio = new WeaponAudioManager();
  private readonly weaponSoundCues = new WeaponSoundCues((sound, pitch) =>
    this.weaponAudio.playHandling(sound, pitch)
  );
  private readonly playerLifecycle: PlayerLifecycle;
  private readonly predictionReconciler = new PredictionReconciler();
  private readonly combatEvents = new CombatEventTracker();
  private readonly remotePlayers: RemotePlayerManager;
  private readonly menuStage: MenuStage;
  private targetManager: TrainingTargetManager | null = null;
  private targetEffects: TargetEffectsManager | null = null;
  private readonly rayDirection = new THREE.Vector3();
  private readonly muzzleOrigin = new THREE.Vector3();
  private readonly remoteOrigin = new THREE.Vector3();
  private readonly remoteMuzzlePos = new THREE.Vector3();
  private readonly tracerStart = new THREE.Vector3();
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
  private isMultiplayerConnected = false;
  private isPracticeRange = false;
  private botLevel: BotLevel | null = null;
  private botMatch: BotMatch | null = null;
  private arenaPaths: ArenaPaths | null = null;
  private gyroSettings: GyroSettings = {
    mode: "off",
    sensitivity: 1,
    isInverted: false,
  };
  private matchState: MatchState = "WAITING";
  private latestLocalServerState: PlayerStateSnapshot | null = null;
  private serverLocalAlive = true;
  private latestOwnerWeaponState: OwnerWeaponStateSnapshot | null = null;
  private localSessionId: string | null = null;
  private shotSequence = 0;
  private lastWeaponSlot = 2;
  private bufferedFireUntilMs = 0;
  private autoReloadRequested = false;
  private stepDistance = 0;
  private readonly shotAccuracy = new ShotAccuracy();
  private lastSpreadPx = -1;
  private lastUnsteadiness = -1;
  private pendingCasing: { weaponId: WeaponId; seconds: number } | null = null;
  private readonly ejectOrigin = new THREE.Vector3();
  private readonly ejectVelocity = new THREE.Vector3();
  private lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
  private isDisposed = false;

  constructor(canvas: HTMLCanvasElement, options: GameEngineOptions = {}) {
    this.canvas = canvas;
    this.options = options;

    const theme = ARENA_THEMES[options.arena ?? DEFAULT_ARENA_ID];
    this.scene = createScene(theme);
    const initialWidth = canvas.clientWidth || window.innerWidth;
    const initialHeight = canvas.clientHeight || window.innerHeight;
    this.camera = createCamera(initialWidth / Math.max(initialHeight, 1));
    this.scene.add(this.camera);
    this.renderer = createRenderer(canvas);
    this.weaponViewModels = new WeaponViewModelManager(this.camera);
    this.weaponEffects = new WeaponEffectsManager(this.scene);
    this.remotePlayers = new RemotePlayerManager(this.scene);
    this.remotePlayers.setFootstepListener((position, isSprinting) => {
      this.weaponAudio.playFootstep(position, isSprinting);
    });
    this.menuStage = new MenuStage(
      this.scene,
      this.camera,
      this.canvas,
      (key, characterId) =>
        this.remotePlayers.createDisplayPlayer(key, characterId)
    );
    this.playerLifecycle = new PlayerLifecycle({
      onStateChange: (snapshot) => {
        this.options.onPlayerLifecycleChange?.(snapshot);
      },
      onDeath: () => {
        this.playerController?.getCollider().setEnabled(false);
        this.cancelWeaponHandling();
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
          const spawnIndex =
            this.botMatch?.pickPlayerSpawn(
              this.spawnPoints.map(({ position }) => position)
            ) ?? Math.floor(Math.random() * this.spawnPoints.length);
          this.respawnAtIndex(spawnIndex);
        }
        this.playerController?.getCollider().setEnabled(true);
        this.refillWeapons();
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

    setupLighting(this.scene, theme);
    this.nightSky = new NightSky(this.scene, theme);
    this.frameRenderer = new FrameRenderer(
      this.renderer,
      this.scene,
      this.camera
    );

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 60;
    this.controls.target.set(0, 1.5, 0);
    this.controls.enabled = false;
    this.controls.update();

    this.environmentManager = new EnvironmentManager(this.scene, theme);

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

    const arena = this.options.arena ?? DEFAULT_ARENA_ID;
    const modelUrl = arenaModelUrl(arena);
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
      this.remotePlayers.loadAssets(),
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
    this.arenaMap = drawArenaMap(
      colliderMeshes,
      ARENA_THEMES[arena].zones
    );

    this.targetManager = new TrainingTargetManager(
      this.scene,
      physicsWorld,
      ARENA_TARGETS[arena]
    );
    this.targetEffects = new TargetEffectsManager(this.scene);

    this.fpsCamera = new FirstPersonCamera(this.camera);
    this.inputManager = new InputManager(this.canvas, (locked) => {
      this.options.onPointerLockChange?.(locked);
    });
    this.playerController = new PlayerController(physicsWorld, this.fpsCamera);
    this.spawnPoints = spawnPointsOf(arena);
    this.refreshTargets();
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

  /** Shows the menu scene, or returns to first person with null. */
  setMenuStage(view: StageView | null): void {
    if (this.isDisposed) {
      return;
    }
    const wasActive = this.menuStage.isActive();
    this.menuStage.setView(view);
    if (wasActive === (view !== null)) {
      return;
    }
    this.refreshTargets();
    this.weaponViewModels.setVisible(!view && this.cameraMode === "fps");
    if (!view) {
      this.fpsCamera?.resetZoom();
      this.fpsCamera?.applyRotation();
      this.playerController?.syncCamera();
    }
  }

  getStageLabels(): StageLabel[] {
    return this.menuStage.getLabels();
  }

  /** Warming up in an online room is offline too, but not the practice range. */
  setPracticeRange(isPracticeRange: boolean, botLevel: BotLevel | null): void {
    if (botLevel !== this.botLevel) {
      this.stopBots();
    }
    this.isPracticeRange = isPracticeRange;
    this.botLevel = botLevel;
    this.refreshTargets();
  }

  /** The bots on the practice range, as if they were players in a match. */
  getBots(): readonly PlayerStateSnapshot[] {
    return this.botMatch?.getSnapshots() ?? [];
  }

  /** Targets and bots only are in the arena on the practice range. */
  private refreshTargets(): void {
    const isOnRange =
      this.isPracticeRange &&
      !this.isMultiplayerConnected &&
      !this.menuStage.isActive();
    this.targetManager?.setActive(isOnRange && !this.botLevel);
    if (isOnRange && this.botLevel) {
      this.startBots(this.botLevel);
    } else {
      this.stopBots();
    }
  }

  private startBots(level: BotLevel): void {
    if (this.botMatch || !this.physicsWorld || !this.playerController) {
      return;
    }
    // Searches only notice that the targets are gone after a step.
    this.physicsWorld.world.step();
    this.arenaPaths ??= new ArenaPaths(
      this.physicsWorld,
      this.spawnPoints.map(({ position }) => position)
    );
    this.combatEvents.reset();
    this.remotePlayers.setLocalTeam(0);
    this.remotePlayers.setFixedDelay(BOT_DELAY_MS);
    this.botMatch = new BotMatch(
      this.physicsWorld,
      this.arenaPaths,
      level,
      {
        onShot: (event) => {
          this.handleRemoteShotEvent(event);
          this.options.onBotShot?.(event);
        },
        onPlayerHit: (hit) => this.takeBotHit(hit),
      },
      this.playerController.getFeetPosition()
    );
    this.playerLifecycle.restart();
    this.refillWeapons();
  }

  private stopBots(): void {
    if (!this.botMatch) {
      return;
    }
    this.botMatch.dispose();
    this.botMatch = null;
    this.remotePlayers.syncPlayers([], null);
    this.remotePlayers.setFixedDelay(null);
    this.playerLifecycle.restart();
  }

  /** The pause menu stops the bots: nobody gets shot while changing settings. */
  private isFrozen(): boolean {
    return this.botMatch !== null && !this.inputManager?.isPointerLocked();
  }

  private stepBots(deltaSeconds: number): void {
    const player = this.playerController;
    if (!this.botMatch || !player || this.isFrozen()) {
      return;
    }
    const feet = player.getFeetPosition();
    const isTarget =
      this.playerLifecycle.isAlive() && !this.playerLifecycle.isProtected();
    this.botMatch.step(
      deltaSeconds,
      feet,
      isTarget
        ? {
            feet,
            top: player.getTop(),
            isCrouching: player.getIsCrouching(),
            colliderHandle: player.getCollider().handle,
            leaning: player.getLeaningBody(),
          }
        : null
    );
  }

  private drawBots(): void {
    if (this.botMatch && this.physicsWorld) {
      this.remotePlayers.syncPlayers(
        this.botMatch.getSnapshots(),
        null,
        null,
        performance.now() - this.physicsWorld.getLagSeconds() * 1000
      );
    }
  }

  private takeBotHit(hit: PlayerHit): void {
    const appliedDamage = this.playerLifecycle.applyDamage(hit.damage);
    if (appliedDamage === 0) {
      return;
    }
    const { bot, weaponId, shotSequence, isHeadshot } = hit;
    const { x, z } = bot.getFeet();
    this.options.onBotHitPlayer?.({
      attackerSessionId: bot.id,
      targetSessionId: PRACTICE_PLAYER_ID,
      weaponId,
      shotSequence,
      appliedDamage,
      remainingHealth: this.playerLifecycle.getSnapshot().currentHealth,
      isHeadshot,
      sourceX: x,
      sourceZ: z,
    });
    if (!this.playerLifecycle.isAlive()) {
      bot.kills++;
      this.options.onBotElimination?.({
        attackerSessionId: bot.id,
        eliminatedSessionId: PRACTICE_PLAYER_ID,
        weaponId,
        shotSequence,
        isHeadshot,
      });
    }
  }

  private refillWeapons(): void {
    this.weaponManager.refill();
    this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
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

  exitPointerLock(): void {
    this.inputManager?.exitPointerLock();
  }

  /** On-screen controls instead of a mouse and keyboard. */
  setTouchMode(isTouchMode: boolean): void {
    this.inputManager?.setTouchMode(isTouchMode);
  }

  getTouchInput(): TouchInput | null {
    return this.inputManager?.touch ?? null;
  }

  applySettings(settings: GameSettings): void {
    this.gyroSettings = settings.gyro;
    this.fpsCamera?.setSensitivity(settings.sensitivity);
    this.fpsCamera?.setAimSensitivity(settings.aimSensitivity);
    this.fpsCamera?.setFieldOfView(settings.fieldOfView);
    this.inputManager?.setBindings(settings.bindings);
    this.inputManager?.setTapToAim(settings.tapToAim);
    this.weaponAudio.setMasterVolume(settings.volume);
    this.frameRenderer.setQuality(settings.graphics);
    this.nightSky.setMotesVisible(settings.graphics === "high");
  }

  playMenuSound(sound: MenuSound): void {
    this.weaponAudio.playMenuSound(sound);
  }

  playHitConfirm(
    isHeadshot: boolean,
    isKill: boolean,
    hitPoint?: { x: number; y: number; z: number }
  ): void {
    if (hitPoint) {
      this.weaponEffects.spawnBodyHit(
        hitPoint,
        this.camera.getWorldPosition(this.muzzleOrigin),
        isHeadshot
      );
    }
    this.weaponAudio.playHitConfirm(isHeadshot, isKill);
  }

  playHurt(): void {
    this.weaponAudio.playHurt();
  }

  playCountdownBeep(isFinal: boolean): void {
    this.weaponAudio.playCountdownBeep(isFinal);
  }

  private resolveSlotRequest(request: WeaponSlotRequest): number {
    if (typeof request === "number") {
      return request;
    }
    if (request === "last") {
      return this.lastWeaponSlot;
    }
    const current =
      this.weaponManager.getEquippedWeapon()?.definition.slot ?? 1;
    const count = WEAPON_LIST.length;
    const step = request === "next" ? 1 : -1;
    return ((current - 1 + step + count) % count) + 1;
  }

  switchWeaponSlot(slot: number): boolean {
    if (this.isDisposed) {
      return false;
    }

    const previousSlot =
      this.weaponManager.getEquippedWeapon()?.definition.slot ?? null;
    if (previousSlot !== null && previousSlot !== slot) {
      this.lastWeaponSlot = previousSlot;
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
      this.cancelWeaponHandling();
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

    const prevEquippedId =
      this.weaponManager.getEquippedWeapon()?.definition.id ?? null;

    this.latestOwnerWeaponState = weaponState;
    const equippedChanged =
      this.weaponManager.applyAuthoritativeState(weaponState);

    if (equippedChanged || prevEquippedId !== weaponState.equippedWeaponId) {
      this.cancelWeaponHandling();
      this.weaponViewModels.setEquippedWeapon(weaponState.equippedWeaponId);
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
    localSessionId: string | null,
    serverTick: number | null = null,
    localTeam = 0
  ): void {
    // The bots are drawn as remote players too, and come from here.
    if (this.isDisposed || this.botMatch) {
      return;
    }
    this.localSessionId = localSessionId;
    this.remotePlayers.setLocalTeam(localTeam);
    this.remotePlayers.syncPlayers(remotePlayers, localSessionId, serverTick);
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
    // The server only knows the eyes; the flash belongs at the end of the gun.
    if (this.remotePlayers.playShot(event.shooterSessionId, this.remoteMuzzlePos)) {
      this.tracerStart.copy(this.remoteMuzzlePos);
    } else {
      this.tracerStart.copy(this.remoteOrigin);
    }
    this.weaponEffects.spawnMuzzleFlash(this.remoteMuzzlePos);
    this.weaponAudio.playRemoteFire(event.weaponId, this.remoteMuzzlePos);

    if (event.hits.length > 0) {
      for (const hit of event.hits) {
        const endPoint = {
          x: hit.positionX,
          y: hit.positionY,
          z: hit.positionZ,
        };
        this.weaponEffects.spawnTracer(this.tracerStart, endPoint);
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
          }, event.weaponId);
        } else if (hit.hitType === "player") {
          this.weaponEffects.spawnBodyHit(
            endPoint,
            this.remoteOrigin,
            hit.isHeadshot ?? false
          );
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
    this.weaponEffects.spawnTracer(this.tracerStart, endPoint);
    if (localHit) {
      this.weaponEffects.spawnImpact(localHit, event.weaponId);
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
        this.refreshTargets();
        this.matchState = "WAITING";
        this.latestLocalServerState = null;
        this.serverLocalAlive = true;
        this.latestOwnerWeaponState = null;
        this.localSessionId = null;
        this.movementSequence = 0;
        this.shotSequence = 0;
        this.shotAccuracy.reset();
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
    this.refreshTargets();
    this.matchState = matchState;
    this.latestLocalServerState = localPlayer;

    if (!localPlayer || !this.playerController) {
      return;
    }

    if (prevMatchState === "FINISHED" && matchState !== "FINISHED") {
      this.predictionReconciler.reset();
      this.movementSequence = 0;
      this.shotSequence = 0;
      this.shotAccuracy.reset();
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.cancelWeaponHandling();
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
      this.playerController.clearVisualCorrection();
    }

    if (prevMatchState !== "COUNTDOWN" && matchState === "COUNTDOWN") {
      // Count down at the real spawn, so "GO" does not teleport anyone.
      this.playerController.spawnAt(
        new THREE.Vector3(
          localPlayer.positionX,
          localPlayer.positionY,
          localPlayer.positionZ
        ),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          localPlayer.yaw
        )
      );
      this.playerController.syncCamera();
      this.cancelWeaponHandling();
      this.weaponEffects.clearTemporaryEffects();
    }

    if (prevMatchState !== "IN_PROGRESS" && matchState === "IN_PROGRESS") {
      this.predictionReconciler.reset();
      this.movementSequence = 0;
      this.shotSequence = 0;
      this.shotAccuracy.reset();
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
    }

    const wasAlive = this.serverLocalAlive;
    this.serverLocalAlive = localPlayer.isAlive;
    if (wasAlive && !localPlayer.isAlive) {
      this.cancelWeaponHandling();
      this.weaponEffects.clearTemporaryEffects();
      this.combatEvents.reset();
    } else if (!wasAlive && localPlayer.isAlive) {
      this.shotSequence = 0;
      this.shotAccuracy.reset();
      this.lastMultiplayerFireAtMs = Number.NEGATIVE_INFINITY;
      this.cancelWeaponHandling();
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

  /** The arena from above, once it has loaded. */
  getArenaMap(): HTMLCanvasElement | null {
    return this.arenaMap;
  }

  /** Where the player's eyes are and which way they look. */
  getViewPose(): ViewPose {
    const { x, y, z } = this.camera.position;
    this.viewAngles.setFromQuaternion(this.camera.quaternion, "YXZ");
    return { x, y, z, yaw: this.viewAngles.y };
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

    this.botMatch?.dispose();
    this.botMatch = null;

    this.playerController?.dispose();
    this.playerController = null;

    this.arenaColliders?.clear();
    this.arenaColliders = null;

    this.physicsWorld?.dispose();
    this.physicsWorld = null;

    this.playerLifecycle.dispose();
    this.predictionReconciler.reset();
    this.menuStage.dispose();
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
    this.nightSky.dispose();
    this.frameRenderer.dispose();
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
    this.frameRenderer.setSize(width, height);
  };

  private readonly handleCasingLanded = (
    position: THREE.Vector3,
    size: number
  ): void => {
    this.weaponAudio.playCasing(position, size);
  };

  /** Drops the sounds and casing a pump, bolt or reload still had to come. */
  private cancelWeaponHandling(): void {
    this.weaponSoundCues.cancel();
    this.pendingCasing = null;
  }

  /** Runs after the view model moved, so the casing leaves the actual port. */
  private updatePendingCasing(deltaSeconds: number): void {
    const pending = this.pendingCasing;
    if (!pending) {
      return;
    }
    if (pending.weaponId !== this.weaponManager.getEquippedWeapon()?.definition.id) {
      this.pendingCasing = null;
      return;
    }
    if (pending.seconds > 0) {
      pending.seconds -= deltaSeconds;
      return;
    }
    this.pendingCasing = null;
    this.ejectCasing(pending.weaponId);
  }

  private ejectCasing(weaponId: WeaponId): void {
    const origin = this.weaponViewModels.getEjectWorldPosition(this.ejectOrigin);
    if (!origin || !this.physicsWorld || !this.playerController) {
      return;
    }
    const floor = this.physicsWorld.castRayWithNormal(
      origin,
      { x: 0, y: -1, z: 0 },
      12,
      this.playerController.getCollider()
    );
    if (!floor) {
      return;
    }
    // Out to the right, slightly up and back.
    this.ejectVelocity
      .set(
        1.5 + Math.random() * 0.8,
        1.3 + Math.random() * 0.7,
        0.2 + Math.random() * 0.5
      )
      .applyQuaternion(this.camera.quaternion);
    this.weaponEffects.ejectCasing(
      origin,
      this.ejectVelocity,
      floor.point.y,
      WEAPON_CASINGS[weaponId]
    );
  }

  private updateZoom(
    aimFov: number | null,
    widening: number,
    deltaSeconds: number
  ): void {
    if (this.fpsCamera) {
      this.fpsCamera.updateZoom(aimFov, widening, deltaSeconds);
      this.weaponViewModels.setLensScale(this.fpsCamera.getViewModelScale());
    }
  }

  /** Crosshair gap mirrors real accuracy; written straight to CSS to skip React. */
  private publishCrosshairSpread(
    spreadRadians: number,
    steadyRadians: number
  ): void {
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const px = Math.round(
      (Math.tan(spreadRadians) / Math.tan(halfFov)) *
        (this.canvas.clientHeight / 2)
    );
    if (px !== this.lastSpreadPx) {
      this.lastSpreadPx = px;
      this.canvas.parentElement?.style.setProperty("--spread", `${px}px`);
    }
    // Over the sights the lines only fade in while the gun is not steady.
    const unsteadiness =
      Math.round(Math.min(1, (spreadRadians - steadyRadians) / 0.008) * 20) / 20;
    if (unsteadiness !== this.lastUnsteadiness) {
      this.lastUnsteadiness = unsteadiness;
      this.canvas.parentElement?.style.setProperty(
        "--unsteady",
        String(unsteadiness)
      );
    }
  }

  private updateOtherPlayers(deltaSeconds: number): void {
    if (this.isFrozen()) {
      return;
    }
    this.drawBots();
    this.remotePlayers.update(deltaSeconds);
  }

  private hitBots(
    botMatch: BotMatch,
    shots: readonly PelletShotResult[],
    weapon: WeaponDefinition
  ): void {
    const hits = botMatch.receiveShots(
      shots,
      weapon,
      this.camera.position,
      this.playerController?.getFeetPosition() ?? this.camera.position
    );
    if (hits.length === 0) {
      return;
    }
    const shotSequence = this.shotSequence - 1;
    this.options.onPlayerHitBot?.({
      weaponId: weapon.id,
      shotSequence,
      hitCount: hits.length,
      eliminated: hits.some((hit) => hit.isKill),
      damage: hits.reduce((sum, hit) => sum + hit.damage, 0),
      isHeadshot: hits.some((hit) => hit.isHeadshot),
      hitPoint: hits[0].point,
    });
    for (const { bot, isKill, isHeadshot } of hits) {
      if (isKill) {
        this.options.onBotElimination?.({
          attackerSessionId: PRACTICE_PLAYER_ID,
          eliminatedSessionId: bot.id,
          weaponId: weapon.id,
          shotSequence,
          isHeadshot,
        });
      }
    }
  }

  private startLoop(): void {
    this.lastFrameTimeMs = performance.now();

    const tick = (nowMs: number): void => {
      if (this.isDisposed) {
        return;
      }

      const deltaSeconds = (nowMs - this.lastFrameTimeMs) / 1000;
      this.lastFrameTimeMs = nowMs;
      // Taken every frame, so turning the phone in a menu never adds up.
      const gyroTurn = gyroSensor.consumeTurn();

      if (this.cameraMode === "fps" && this.menuStage.isActive()) {
        // Keys and clicks made in the menus must not carry into the game.
        this.inputManager?.consumeWeaponSlotRequest();
        this.inputManager?.consumeWeaponInput();
        this.inputManager?.consumeMouseDelta();
        this.menuStage.update(deltaSeconds);
        this.weaponEffects.update(deltaSeconds);
        this.nightSky.update(deltaSeconds);
        this.frameRenderer.render();
        this.animationFrameId = requestAnimationFrame(tick);
        return;
      }

      if (
        this.cameraMode === "fps" &&
        this.physicsWorld &&
        this.playerController &&
        this.inputManager &&
        this.fpsCamera
      ) {
        if (!this.isFrozen()) {
          this.playerLifecycle.update(deltaSeconds);
        }

        const isAlive =
          this.playerLifecycle.isAlive() &&
          (!this.isMultiplayerConnected || this.serverLocalAlive);

        if (!isAlive) {
          this.inputManager.consumeWeaponSlotRequest();
          this.inputManager.consumeWeaponInput();
          this.inputManager.releaseAim();
          this.inputManager.consumeMouseDelta();
          this.fpsCamera.updateRecoil(deltaSeconds);
          this.updateZoom(null, 0, deltaSeconds);
          this.playerController.applyVisualSmoothing(deltaSeconds);
          this.playerController.syncCamera();
          this.weaponEffects.update(deltaSeconds);
          this.targetManager?.update(deltaSeconds);
          this.targetEffects?.update(deltaSeconds);
          if (this.botMatch) {
            this.physicsWorld.step(deltaSeconds, (dt) => this.stepBots(dt));
          }
          this.updateOtherPlayers(deltaSeconds);
          this.nightSky.update(deltaSeconds);
          this.frameRenderer.render();
          this.animationFrameId = requestAnimationFrame(tick);
          return;
        }

        const slotRequest = this.inputManager.consumeWeaponSlotRequest();
        if (slotRequest !== null) {
          this.switchWeaponSlot(this.resolveSlotRequest(slotRequest));
        }

        const weaponInput = this.inputManager.consumeWeaponInput();
        // An empty magazine reloads itself once per empty state.
        const current = this.weaponManager.getEquippedWeapon();
        if (current && current.ammoInMagazine === 0 && !current.isReloading) {
          if (!this.autoReloadRequested && current.reserveAmmo > 0) {
            this.autoReloadRequested = true;
            weaponInput.reloadRequested = true;
          }
        } else {
          this.autoReloadRequested = false;
        }
        // A click slightly before the weapon is ready still counts.
        if (weaponInput.fireJustPressed) {
          this.bufferedFireUntilMs = nowMs + 160;
        }
        const firePressed = nowMs <= this.bufferedFireUntilMs;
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
            this.options.onWeaponChange?.(this.weaponManager.getSnapshot());
          }

          const reloadFinished = this.weaponManager.update(deltaSeconds);
          const equippedBefore = this.weaponManager.getEquippedWeapon();
          if (reloadFinished) {
            if (this.isPracticeRange && equippedBefore) {
              // Practice should not end for lack of ammo.
              equippedBefore.reserveAmmo = equippedBefore.definition.reserveAmmo;
            }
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

        const stance = this.playerController.getStance();
        const spread = equipped
          ? this.shotAccuracy.getSpreadRadians(equipped.definition)
          : 0;
        this.publishCrosshairSpread(
          spread,
          equipped
            ? equipped.definition.spreadRadians *
                equipped.definition.adsSpreadMultiplier
            : 0
        );
        this.updateZoom(
          isAiming && equipped ? equipped.definition.adsFov : null,
          stance.isSprinting && stance.isMoving ? 5 : 0,
          deltaSeconds
        );

        let firedWeapon = null;
        if (this.isMultiplayerConnected) {
          if (
            this.matchState === "IN_PROGRESS" &&
            equipped &&
            !equipped.isReloading &&
            equipped.ammoInMagazine > 0
          ) {
            const wantsToFire =
              equipped.definition.fireMode === "auto"
                ? weaponInput.fireHeld
                : firePressed;
            const cooldownMs = 60_000 / equipped.definition.rpm;
            if (
              wantsToFire &&
              nowMs - this.lastMultiplayerFireAtMs >= cooldownMs
            ) {
              // Keep the weapon's true rate of fire instead of rounding up to a frame.
              const dueAtMs = this.lastMultiplayerFireAtMs + cooldownMs;
              this.lastMultiplayerFireAtMs =
                nowMs - dueAtMs < 34 ? dueAtMs : nowMs;
              const { yaw, pitch } = this.fpsCamera.getAimOrientation();
              const viewTick = this.remotePlayers.getViewTick();
              this.options.onWeaponFireRequest?.({
                shotSequence: this.shotSequence,
                yaw,
                pitch,
                isNewTriggerPress: firePressed,
                ...(viewTick !== null ? { viewTick } : {}),
              });
              firedWeapon = equipped;
            }
          }
        } else {
          firedWeapon = this.weaponManager.tryFire(
            nowMs,
            weaponInput.fireHeld,
            firePressed
          );
        }
        if (firedWeapon) {
          this.bufferedFireUntilMs = 0;
          this.playerLifecycle.endProtection();
          const def = firedWeapon.definition;
          this.weaponAudio.playFire(def.id);
          this.weaponSoundCues.fired(def.id);
          const shots = this.weaponShooter.fireHitscan(
            this.camera,
            this.physicsWorld,
            def,
            this.playerController.getCollider(),
            spread,
            this.shotSequence++
          );

          this.weaponViewModels.getMuzzleWorldPosition(this.muzzleOrigin);
          for (const shot of shots) {
            this.weaponEffects.spawnTracer(this.muzzleOrigin, shot.endPoint);
            if (
              shot.hit &&
              !this.botMatch?.hasCollider(shot.hit.colliderHandle)
            ) {
              this.weaponEffects.spawnImpact(shot.hit, def.id);
            }
          }

          if (this.botMatch) {
            this.hitBots(this.botMatch, shots, def);
          } else if (!this.isMultiplayerConnected && this.targetManager && this.targetEffects) {
            const outcomes = this.targetManager.processShotHits(
              shots,
              def.damage
            );
            if (outcomes.length > 0) {
              this.options.onHitFeedback?.(outcomes.length);
            }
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
          const recoilScale = adsRecoilScale * crouchRecoilScale;
          const effectiveRecoil = def.recoilPitch * recoilScale;
          const kick = getRecoilKick(def, this.shotAccuracy.recordShot(def));

          this.fpsCamera.applyRecoil(
            kick.pitch * recoilScale,
            kick.yaw * recoilScale + (Math.random() - 0.5) * effectiveRecoil * 0.2
          );
          this.weaponViewModels.triggerFireFeedback(effectiveRecoil);
          this.pendingCasing = {
            weaponId: def.id,
            seconds: WEAPON_CASINGS[def.id].delay,
          };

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
        const { mode, sensitivity, isInverted } = this.gyroSettings;
        if (
          this.inputManager.isPointerLocked() &&
          (mode === "always" || (mode === "scoped" && isAiming))
        ) {
          this.fpsCamera.applyGyroTurn(
            gyroTurn.yaw * sensitivity,
            gyroTurn.pitch * sensitivity * (isInverted ? -1 : 1)
          );
        }
        this.fpsCamera.updateRecoil(deltaSeconds);

        const controller = this.playerController;
        const { inputManager } = this;
        // Everyone holds position until the countdown ends.
        const inputState =
          this.isMultiplayerConnected && this.matchState !== "IN_PROGRESS"
            ? STANDING_STILL
            : inputManager.getMovementInput();
        const camera = this.fpsCamera;

        this.physicsWorld.step(deltaSeconds, (fixedDt) => {
          controller.fixedUpdate(fixedDt, inputState);
          this.stepBots(fixedDt);
          this.shotAccuracy.step(controller.getStance(), isAiming, fixedDt);
          inputManager.consumeJump();
          // Online, idle frames are sent too: the server only moves players on input.
          if (this.isMultiplayerConnected && this.matchState === "IN_PROGRESS") {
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
              isAiming,
              peek: inputState.peek,
            };
            this.predictionReconciler.recordSentInput(movementInput);
            this.options.onMovementInput?.(movementInput);
          }
        });

        controller.applyVisualSmoothing(deltaSeconds);
        controller.syncCamera();
        this.weaponAudio.updateListener(this.camera);
        const { speed, grounded, sprinting, crouching } =
          controller.getTelemetry();
        this.weaponViewModels.setMovement(speed, grounded, deltaSeconds);
        this.weaponViewModels.setPeek(controller.getPeek());
        if (grounded && !crouching && speed > 1) {
          this.stepDistance += speed * deltaSeconds;
          if (this.stepDistance >= 1.9) {
            this.stepDistance = 0;
            this.weaponAudio.playFootstep(null, sprinting);
          }
        }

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
        this.weaponSoundCues.update(
          equipped?.definition.id ?? null,
          activeReloadProgress,
          deltaSeconds
        );
        this.updatePendingCasing(deltaSeconds);
        this.weaponEffects.update(deltaSeconds, this.handleCasingLanded);
        this.targetManager?.update(deltaSeconds);
        this.targetEffects?.update(deltaSeconds);
        this.updateOtherPlayers(deltaSeconds);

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

      this.nightSky.update(deltaSeconds);
      this.frameRenderer.render();
      this.animationFrameId = requestAnimationFrame(tick);
    };

    this.animationFrameId = requestAnimationFrame(tick);
  }
}
