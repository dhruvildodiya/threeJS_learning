import { GAME_CONFIG, type ArenaId, type WeaponId } from "@combat-zone/game-config";
import { areTeammates } from "@combat-zone/shared";
import type {
  GameMode,
  MatchResult,
  MatchState,
  MovementInput,
  OwnerWeaponStateSnapshot,
  PlayerDamagedEvent,
  PlayerEliminatedEvent,
  PlayerRespawnedEvent,
  PlayerStateSnapshot,
  ShotHitConfirmedEvent,
  WeaponFireRequest,
  WeaponShotEvent,
} from "@combat-zone/shared";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  arenaModelUrl,
  type EnvironmentStatus,
} from "../engine/EnvironmentManager";
import {
  GameEngine,
  type CameraMode,
  type CameraPreset,
} from "../engine/GameEngine";
import type { StageLabel, StageView } from "../engine/MenuStage";
import type { PlayerTelemetry } from "../player/PlayerController";
import type { PlayerLifecycleSnapshot } from "../player/PlayerLifecycle";
import type { PredictionDiagnostics } from "../player/PredictionReconciler";
import { CombatEventTracker } from "../players/combatEventUtils";
import { FireTracker } from "../players/FireTracker";
import type { RemoteInterpolationDiagnostics } from "../players/RemotePlayerManager";
import {
  addKillFeedEntry,
  formatPlayerName,
  pruneKillFeedEntries,
  type KillFeedEntry,
} from "../players/scoreboardUtils";
import { KillAnnouncer } from "../players/killAnnouncer";
import { describeGoal, splitTeams } from "../players/teams";
import { estimateServerNow } from "../players/serverClock";
import { PRACTICE_PLAYER_ID } from "../practice/BotMatch";
import type { BotLevel } from "../practice/botSkill";
import type { GameSettings } from "../settings";
import { resolveMatchResultHeader } from "../players/matchResultsUtils";
import type { TargetAimInfo } from "../targets/TrainingTargetManager";
import type { WeaponManagerSnapshot } from "../weapons/WeaponManager";
import type { MenuSound } from "../audio/menuSounds";
import { codeOf } from "../player/keyBindings";
import { CombatHud, isLowOnAmmo } from "./hud/CombatHud";
import { Crosshair } from "./hud/Crosshair";
import { DeathScreen, type KillerInfo } from "./hud/DeathScreen";
import { FireMarks } from "./hud/FireMarks";
import { KillFeed } from "./hud/KillFeed";
import { MiniMap } from "./hud/MiniMap";
import type { SubscribePing } from "./hud/PingHud";
import { ScoreHud } from "./hud/ScoreHud";
import { Scoreboard } from "./hud/Scoreboard";
import { TouchControls } from "./hud/TouchControls";

const PRESETS: readonly { id: CameraPreset; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "north", label: "North" },
  { id: "east", label: "East" },
  { id: "top", label: "Top" },
];

/** The few engine controls the menus need. */
export interface EngineApi {
  requestPointerLock(): void;
  getStageLabels(): StageLabel[];
  playMenuSound(sound: MenuSound): void;
}

interface Announcement {
  readonly id: number;
  readonly title: string | null;
  readonly detail: string;
}

export interface ArenaViewportProps {
  engineApiRef: RefObject<EngineApi | null>;
  settings: GameSettings;
  /** Shows on-screen controls. */
  isTouch: boolean;
  onPointerLockChange: (locked: boolean) => void;
  isHudVisible: boolean;
  /** The scene behind the menus; null while playing. */
  stageView: StageView | null;
  /** Puts up the targets to shoot at. */
  isPracticeRange: boolean;
  /** Bots that shoot back instead of targets; null for the targets. */
  botLevel: BotLevel | null;
  /** Changing it means mounting this again. */
  arena: ArenaId;
  onReady: () => void;
  isReconnecting?: boolean;
  serverTick?: number | null;
  /** The results menu has taken over the screen. */
  isShowingResults: boolean;
  players?: readonly PlayerStateSnapshot[];
  remotePlayers?: readonly PlayerStateSnapshot[];
  localPlayer?: PlayerStateSnapshot | null;
  ownerWeaponState?: OwnerWeaponStateSnapshot | null;
  localSessionId?: string | null;
  isMultiplayerConnected?: boolean;
  matchState?: MatchState;
  mode?: GameMode;
  teamScores?: readonly [number, number];
  countdownEndsAtMs?: number;
  matchEndsAtMs?: number;
  matchResult?: MatchResult | null;
  subscribePing: SubscribePing;
  onMovementInput?: (input: MovementInput) => void;
  onWeaponSwitchRequest?: (weaponId: WeaponId) => void;
  onWeaponReloadRequest?: () => void;
  onWeaponFireRequest?: (request: WeaponFireRequest) => void;
  registerShotEventHandler?: (
    handler: (event: WeaponShotEvent) => void
  ) => () => void;
  registerDamageEventHandler?: (
    handler: (event: PlayerDamagedEvent) => void
  ) => () => void;
  registerEliminationEventHandler?: (
    handler: (event: PlayerEliminatedEvent) => void
  ) => () => void;
  registerRespawnEventHandler?: (
    handler: (event: PlayerRespawnedEvent) => void
  ) => () => void;
  registerHitConfirmEventHandler?: (
    handler: (event: ShotHitConfirmedEvent) => void
  ) => () => void;
}

export function ArenaViewport({
  engineApiRef,
  settings,
  isTouch,
  onPointerLockChange,
  isHudVisible,
  stageView,
  isPracticeRange,
  botLevel,
  arena,
  onReady,
  isReconnecting = false,
  serverTick = null,
  isShowingResults,
  players = [],
  remotePlayers = [],
  localPlayer = null,
  ownerWeaponState = null,
  localSessionId = null,
  isMultiplayerConnected = false,
  matchState = "WAITING",
  mode = "ffa",
  teamScores = [0, 0],
  countdownEndsAtMs = 0,
  matchEndsAtMs = 0,
  matchResult = null,
  subscribePing,
  onMovementInput,
  onWeaponSwitchRequest,
  onWeaponReloadRequest,
  onWeaponFireRequest,
  registerShotEventHandler,
  registerDamageEventHandler,
  registerEliminationEventHandler,
  registerRespawnEventHandler,
  registerHitConfirmEventHandler,
}: ArenaViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const onMovementInputRef = useRef(onMovementInput);
  onMovementInputRef.current = onMovementInput;
  const onWeaponSwitchRequestRef = useRef(onWeaponSwitchRequest);
  onWeaponSwitchRequestRef.current = onWeaponSwitchRequest;
  const onWeaponReloadRequestRef = useRef(onWeaponReloadRequest);
  onWeaponReloadRequestRef.current = onWeaponReloadRequest;
  const onWeaponFireRequestRef = useRef(onWeaponFireRequest);
  onWeaponFireRequestRef.current = onWeaponFireRequest;
  const [cameraMode, setCameraMode] = useState<CameraMode>("fps");
  const [activePreset, setActivePreset] = useState<CameraPreset>("overview");
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const scoreboardKey = settings.bindings.scoreboard;
  const [hitDamage, setHitDamage] = useState<{
    id: number;
    amount: number;
    isHeadshot: boolean;
  } | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [killer, setKiller] = useState<KillerInfo | null>(null);
  const announcerRef = useRef(new KillAnnouncer());
  const playersRef = useRef(players);
  playersRef.current = players;
  const onPointerLockChangeRef = useRef(onPointerLockChange);
  onPointerLockChangeRef.current = onPointerLockChange;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const [spawnNames, setSpawnNames] = useState<readonly string[]>([]);
  const [telemetry, setTelemetry] = useState<PlayerTelemetry | null>(null);
  const [weaponState, setWeaponState] = useState<WeaponManagerSnapshot | null>(
    null
  );
  const [hitMarkerActive, setHitMarkerActive] = useState(false);
  const [killMarkerActive, setKillMarkerActive] = useState(false);
  const [isAiming, setIsAiming] = useState(false);
  const [isSniperScope, setIsSniperScope] = useState(false);
  const [aimedTarget, setAimedTarget] = useState<TargetAimInfo | null>(null);
  const [lifecycle, setLifecycle] = useState<PlayerLifecycleSnapshot | null>(
    null
  );
  const [predictionDiag, setPredictionDiag] =
    useState<PredictionDiagnostics | null>(null);
  const [remoteDiag, setRemoteDiag] =
    useState<RemoteInterpolationDiagnostics | null>(null);
  const [damageFlashActive, setDamageFlashActive] = useState(false);
  const [mpRespawnRemaining, setMpRespawnRemaining] = useState(0);
  const [respawnDelay, setRespawnDelay] = useState<number>(
    GAME_CONFIG.respawnDelaySeconds
  );
  const [countdownDisplay, setCountdownDisplay] = useState<number | null>(null);
  const [matchBanner, setMatchBanner] = useState<
    "GO!" | "Countdown cancelled" | null
  >(null);
  const [killFeed, setKillFeed] = useState<KillFeedEntry[]>([]);
  const [isScoreboardOpen, setIsScoreboardOpen] = useState(false);
  const hitTimerRef = useRef<number | null>(null);
  const killTimerRef = useRef<number | null>(null);
  const damageTimerRef = useRef<number | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const prevMatchStateRef = useRef<MatchState>(matchState);
  const matchStateRef = useRef<MatchState>(matchState);
  matchStateRef.current = matchState;
  const uiEventTrackerRef = useRef(new CombatEventTracker());
  const fireRef = useRef(new FireTracker());
  const hasBots = isPracticeRange && botLevel !== null;
  const hasBotsRef = useRef(hasBots);
  hasBotsRef.current = hasBots;
  /** Offline the player still needs an id, for the kills. */
  const localId = hasBots ? PRACTICE_PLAYER_ID : localSessionId;
  const localSessionIdRef = useRef(localId);
  localSessionIdRef.current = localId;
  const [practiceScore, setPracticeScore] = useState({ kills: 0, deaths: 0 });
  const isLocalAliveRef = useRef(false);
  const localPlayerRef = useRef(localPlayer);
  localPlayerRef.current = localPlayer;
  const localTeam = localPlayer?.team ?? 0;
  const [envStatus, setEnvStatus] = useState<EnvironmentStatus>({
    source: "loading",
    modelUrl: arenaModelUrl(arena),
    message: `Loading ${arenaModelUrl(arena)}...`,
  });

  const isTeammate = (sessionId: string) =>
    sessionId !== localSessionIdRef.current &&
    areTeammates(
      playersRef.current.find((p) => p.sessionId === sessionId),
      localPlayerRef.current
    );
  const isFightOn = () =>
    hasBotsRef.current || matchStateRef.current === "IN_PROGRESS";
  /** The same for a match and for the bots; only the sender differs. */
  const combatHandlers = {
    shot: (event: WeaponShotEvent) => {
      // Friendly bullets are no danger, and teammates show on the map anyway.
      if (isFightOn() && !isTeammate(event.shooterSessionId)) {
        const pose = isLocalAliveRef.current
          ? (engineRef.current?.getViewPose() ?? null)
          : null;
        fireRef.current.recordShot(event, pose, performance.now());
      }
    },
    damage: (event: PlayerDamagedEvent) => {
      if (!isFightOn()) {
        return;
      }
      const lp = localPlayerRef.current;
      const isLocalAlive = lp ? lp.isAlive : true;
      if (!uiEventTrackerRef.current.shouldProcessDamage(event, isLocalAlive)) {
        return;
      }
      setDamageFlashActive(true);
      engineRef.current?.playHurt();
      fireRef.current.recordDamage(event, performance.now());
      if (damageTimerRef.current !== null) {
        window.clearTimeout(damageTimerRef.current);
      }
      damageTimerRef.current = window.setTimeout(() => {
        setDamageFlashActive(false);
        damageTimerRef.current = null;
      }, 220);
    },
    hitConfirm: (event: ShotHitConfirmedEvent) => {
      if (!isFightOn()) {
        return;
      }
      if (!uiEventTrackerRef.current.shouldProcessHitConfirm(event)) {
        return;
      }
      engineRef.current?.playHitConfirm(
        event.isHeadshot ?? false,
        event.eliminated,
        event.hitPoint
      );
      const { damage } = event;
      if (damage) {
        // Rapid hits add up into one growing number.
        setHitDamage((prev) => ({
          id: event.shotSequence,
          amount: (prev?.amount ?? 0) + damage,
          isHeadshot: event.isHeadshot ?? false,
        }));
      }
      if (event.eliminated) {
        setKillMarkerActive(true);
        if (killTimerRef.current !== null) {
          window.clearTimeout(killTimerRef.current);
        }
        killTimerRef.current = window.setTimeout(() => {
          setKillMarkerActive(false);
          killTimerRef.current = null;
        }, 220);
      } else {
        setHitMarkerActive(true);
        if (hitTimerRef.current !== null) {
          window.clearTimeout(hitTimerRef.current);
        }
        hitTimerRef.current = window.setTimeout(() => {
          setHitMarkerActive(false);
          hitTimerRef.current = null;
        }, 120);
      }
    },
    elimination: (event: PlayerEliminatedEvent) => {
      if (!isFightOn()) {
        return;
      }
      const nowMs = Date.now();
      setKillFeed((prev) => addKillFeedEntry(prev, event, nowMs));
      const fighters = hasBotsRef.current
        ? (engineRef.current?.getBots() ?? [])
        : playersRef.current;
      const nameOf = (sessionId: string) =>
        fighters.find((p) => p.sessionId === sessionId)?.name ||
        formatPlayerName(sessionId);
      if (event.attackerSessionId === localSessionIdRef.current) {
        setPracticeScore((prev) => ({ ...prev, kills: prev.kills + 1 }));
        setAnnouncement({
          id: nowMs,
          title: announcerRef.current.registerKill(nowMs),
          detail: `${event.isHeadshot ? "Headshot" : "Eliminated"}: ${nameOf(event.eliminatedSessionId)}`,
        });
      }
      if (event.eliminatedSessionId === localSessionIdRef.current) {
        announcerRef.current.registerDeath();
        setPracticeScore((prev) => ({ ...prev, deaths: prev.deaths + 1 }));
        const attacker = fighters.find(
          (p) => p.sessionId === event.attackerSessionId
        );
        setKiller({
          name: nameOf(event.attackerSessionId),
          weaponId: event.weaponId,
          isHeadshot: event.isHeadshot ?? false,
          health: attacker?.isAlive ? Math.ceil(attacker.health) : null,
        });
        const delay =
          event.respawnDelaySeconds ?? GAME_CONFIG.respawnDelaySeconds;
        setRespawnDelay(delay);
        setMpRespawnRemaining(delay);
      }
    },
  };
  const combatHandlersRef = useRef(combatHandlers);
  combatHandlersRef.current = combatHandlers;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const engine = new GameEngine(canvas, {
      arena,
      onEnvironmentStatus: setEnvStatus,
      onPointerLockChange: (locked) => {
        setIsPointerLocked(locked);
        onPointerLockChangeRef.current(locked);
      },
      onSpawnPointsLoaded: setSpawnNames,
      onTelemetry: setTelemetry,
      onWeaponChange: setWeaponState,
      onAimChange: (aiming, sniperScope) => {
        setIsAiming(aiming);
        setIsSniperScope(sniperScope);
      },
      onTargetAimChange: setAimedTarget,
      onPlayerLifecycleChange: setLifecycle,
      onPredictionDiagnostics: setPredictionDiag,
      onRemoteDiagnostics: setRemoteDiag,
      onMovementInput: (input) => {
        onMovementInputRef.current?.(input);
      },
      onWeaponSwitchRequest: (weaponId) => {
        onWeaponSwitchRequestRef.current?.(weaponId);
      },
      onWeaponReloadRequest: () => {
        onWeaponReloadRequestRef.current?.();
      },
      onWeaponFireRequest: (request) => {
        onWeaponFireRequestRef.current?.(request);
      },
      onBotShot: (event) => combatHandlersRef.current.shot(event),
      onBotHitPlayer: (event) => combatHandlersRef.current.damage(event),
      onPlayerHitBot: (event) => combatHandlersRef.current.hitConfirm(event),
      onBotElimination: (event) => combatHandlersRef.current.elimination(event),
      onHitFeedback: () => {
        setHitMarkerActive(true);
        if (hitTimerRef.current !== null) {
          window.clearTimeout(hitTimerRef.current);
        }
        hitTimerRef.current = window.setTimeout(() => {
          setHitMarkerActive(false);
          hitTimerRef.current = null;
        }, 110);
      },
    });
    engineRef.current = engine;
    engineApiRef.current = {
      requestPointerLock: () => engine.requestPointerLock(),
      getStageLabels: () => engine.getStageLabels(),
      playMenuSound: (sound) => engine.playMenuSound(sound),
    };
    void engine.start();

    return () => {
      if (hitTimerRef.current !== null) {
        window.clearTimeout(hitTimerRef.current);
        hitTimerRef.current = null;
      }
      if (killTimerRef.current !== null) {
        window.clearTimeout(killTimerRef.current);
        killTimerRef.current = null;
      }
      if (damageTimerRef.current !== null) {
        window.clearTimeout(damageTimerRef.current);
        damageTimerRef.current = null;
      }
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      engine.dispose();
      engineRef.current = null;
      engineApiRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMenuStage(stageView);
  }, [stageView]);

  useEffect(() => {
    engineRef.current?.setPracticeRange(isPracticeRange, botLevel);
  }, [isPracticeRange, botLevel]);

  useEffect(() => {
    if (envStatus.source !== "loading") {
      onReadyRef.current();
    }
  }, [envStatus]);

  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings, envStatus]);

  useEffect(() => {
    engineRef.current?.setTouchMode(isTouch);
  }, [isTouch, envStatus]);
  const getTouchInput = useCallback(
    () => engineRef.current?.getTouchInput() ?? null,
    []
  );

  const getPose = useCallback(
    () => engineRef.current?.getViewPose() ?? null,
    []
  );
  const getTeammates = useCallback(
    () =>
      playersRef.current.flatMap((player) =>
        player.isAlive &&
        player.sessionId !== localPlayerRef.current?.sessionId &&
        areTeammates(player, localPlayerRef.current)
          ? [{ x: player.positionX, z: player.positionZ }]
          : []
      ),
    []
  );
  const getArena = useCallback(
    () => engineRef.current?.getArenaMap() ?? null,
    []
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === "F3") {
        event.preventDefault();
        setShowDebug((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!hitDamage) {
      return;
    }
    const timer = window.setTimeout(() => setHitDamage(null), 700);
    return () => window.clearTimeout(timer);
  }, [hitDamage]);

  useEffect(() => {
    if (!announcement) {
      return;
    }
    const timer = window.setTimeout(() => setAnnouncement(null), 2200);
    return () => window.clearTimeout(timer);
  }, [announcement]);

  useEffect(() => {
    if (countdownDisplay !== null) {
      engineRef.current?.playCountdownBeep(false);
    }
  }, [countdownDisplay]);

  useEffect(() => {
    engineRef.current?.syncRemotePlayers(
      // Until the match starts the local camera is not at its server spawn.
      // Afterwards everyone moves to the results line-up.
      matchState === "IN_PROGRESS" || (matchState === "FINISHED" && !isShowingResults)
        ? remotePlayers
        : [],
      localSessionId,
      serverTick,
      localTeam
    );
  }, [
    remotePlayers,
    localSessionId,
    serverTick,
    localTeam,
    matchState,
    isShowingResults,
  ]);

  useEffect(() => {
    engineRef.current?.syncLocalPlayerState(
      localPlayer,
      isMultiplayerConnected,
      matchState
    );
  }, [localPlayer, isMultiplayerConnected, matchState]);

  useEffect(() => {
    const prev = prevMatchStateRef.current;
    prevMatchStateRef.current = matchState;

    if (!isMultiplayerConnected) {
      setCountdownDisplay(null);
      setMatchBanner(null);
      return;
    }

    if (prev === "COUNTDOWN" && matchState === "IN_PROGRESS") {
      uiEventTrackerRef.current.reset();
      announcerRef.current.reset();
      setKiller(null);
      engineRef.current?.playCountdownBeep(true);
      setMatchBanner("GO!");
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
      bannerTimerRef.current = window.setTimeout(() => {
        setMatchBanner(null);
        bannerTimerRef.current = null;
      }, 1100);
    } else if (prev === "COUNTDOWN" && matchState === "WAITING") {
      setMatchBanner("Countdown cancelled");
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
      bannerTimerRef.current = window.setTimeout(() => {
        setMatchBanner(null);
        bannerTimerRef.current = null;
      }, 1800);
    } else if (prev === "FINISHED" && matchState !== "FINISHED") {
      // A rematch skips the lobby and goes straight to the countdown.
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      setMatchBanner(null);
      setKillFeed([]);
      setDamageFlashActive(false);
      fireRef.current.clear();
      setHitMarkerActive(false);
      setKillMarkerActive(false);
      setMpRespawnRemaining(0);
      setIsScoreboardOpen(false);
      uiEventTrackerRef.current.reset();
    }
  }, [isMultiplayerConnected, matchState]);

  useEffect(() => {
    if (!isShowingResults) {
      return;
    }
    setIsScoreboardOpen(false);
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    if (isTouch) {
      engineRef.current?.exitPointerLock();
    }
  }, [isShowingResults, isTouch]);

  useEffect(() => {
    if (!isMultiplayerConnected || matchState !== "COUNTDOWN" || countdownEndsAtMs <= 0) {
      setCountdownDisplay(null);
      return;
    }

    const tick = () => {
      const remainingMs = Math.max(0, countdownEndsAtMs - estimateServerNow());
      const seconds = Math.ceil(remainingMs / 1000);
      setCountdownDisplay(seconds > 0 ? Math.min(5, seconds) : 1);
    };

    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [isMultiplayerConnected, matchState, countdownEndsAtMs]);

  useEffect(() => {
    engineRef.current?.syncOwnerWeaponState(
      ownerWeaponState,
      isMultiplayerConnected
    );
  }, [ownerWeaponState, isMultiplayerConnected]);

  useEffect(
    () =>
      registerShotEventHandler?.((event) => {
        engineRef.current?.handleRemoteShotEvent(event);
        combatHandlersRef.current.shot(event);
      }),
    [registerShotEventHandler]
  );
  useEffect(
    () =>
      registerDamageEventHandler?.((event) =>
        combatHandlersRef.current.damage(event)
      ),
    [registerDamageEventHandler]
  );
  useEffect(
    () =>
      registerHitConfirmEventHandler?.((event) =>
        combatHandlersRef.current.hitConfirm(event)
      ),
    [registerHitConfirmEventHandler]
  );
  useEffect(
    () =>
      registerEliminationEventHandler?.((event) =>
        combatHandlersRef.current.elimination(event)
      ),
    [registerEliminationEventHandler]
  );

  useEffect(() => {
    if (killFeed.length === 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setKillFeed((prev) => pruneKillFeedEntries(prev, Date.now()));
    }, 250);
    return () => window.clearInterval(timer);
  }, [killFeed.length > 0]);

  useEffect(() => {
    if (!isMultiplayerConnected) {
      setKillFeed([]);
      setIsScoreboardOpen(false);
      setDamageFlashActive(false);
      fireRef.current.clear();
      setHitMarkerActive(false);
      setKillMarkerActive(false);
      setMpRespawnRemaining(0);
      setAnnouncement(null);
      setPracticeScore({ kills: 0, deaths: 0 });
      announcerRef.current.reset();
      uiEventTrackerRef.current.reset();
      return;
    }

    const handleDown = (event: KeyboardEvent | MouseEvent) => {
      if (codeOf(event) !== scoreboardKey) {
        return;
      }
      if (isShowingResults) {
        return;
      }
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      event.preventDefault();
      setIsScoreboardOpen(true);
    };

    const handleUp = (event: KeyboardEvent | MouseEvent) => {
      if (codeOf(event) !== scoreboardKey) {
        return;
      }
      if (
        !(
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement
        )
      ) {
        event.preventDefault();
      }
      setIsScoreboardOpen(false);
    };

    const handleBlur = () => {
      setIsScoreboardOpen(false);
    };

    window.addEventListener("keydown", handleDown);
    window.addEventListener("keyup", handleUp);
    window.addEventListener("mousedown", handleDown);
    window.addEventListener("mouseup", handleUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleDown);
      window.removeEventListener("keyup", handleUp);
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("mouseup", handleUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isMultiplayerConnected, hasBots, botLevel, isShowingResults, scoreboardKey]);

  useEffect(() => {
    if (!registerRespawnEventHandler) {
      return;
    }
    return registerRespawnEventHandler((event) => {
      if (
        localSessionIdRef.current &&
        event.sessionId === localSessionIdRef.current
      ) {
        setMpRespawnRemaining(0);
        setDamageFlashActive(false);
        fireRef.current.clearIncoming();
        setHitMarkerActive(false);
        setKillMarkerActive(false);
        uiEventTrackerRef.current.reset();
      }
    });
  }, [registerRespawnEventHandler]);

  useEffect(() => {
    if (mpRespawnRemaining <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setMpRespawnRemaining((prev) => Math.max(0, prev - 0.1));
    }, 100);
    return () => window.clearInterval(timer);
  }, [mpRespawnRemaining > 0]);

  const handleModeChange = (mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  };

  const handlePresetClick = (preset: CameraPreset) => {
    setActivePreset(preset);
    engineRef.current?.setCameraPreset(preset);
  };

  const nameOf = (sessionId: string): string =>
    sessionId === PRACTICE_PLAYER_ID
      ? settings.name || "You"
      : (hasBots ? (engineRef.current?.getBots() ?? []) : players).find(
          (p) => p.sessionId === sessionId
        )?.name || formatPlayerName(sessionId);
  const isInMatch = isMultiplayerConnected && matchState === "IN_PROGRESS";
  const isFighting = isInMatch || hasBots;
  const health = isMultiplayerConnected
    ? (localPlayer?.health ?? 0)
    : (lifecycle?.currentHealth ?? 0);
  const maxHealth = isMultiplayerConnected
    ? (localPlayer?.maxHealth ?? GAME_CONFIG.startingHealth)
    : (lifecycle?.maxHealth ?? GAME_CONFIG.startingHealth);
  const finalTitle =
    isMultiplayerConnected &&
    matchState === "FINISHED" &&
    matchResult &&
    !isShowingResults
      ? resolveMatchResultHeader(matchResult, localSessionId).title
      : null;
  const healthPct = Math.max(0, Math.min(100, (health / maxHealth) * 100));
  const isLocalAlive = isMultiplayerConnected
    ? (localPlayer?.isAlive ?? false)
    : lifecycle?.state === "ALIVE";

  isLocalAliveRef.current = isLocalAlive;

  const isPlaying =
    isHudVisible && isLocalAlive && !isShowingResults && cameraMode === "fps";

  return (
    <div className="viewport-wrapper">
      <canvas
        ref={canvasRef}
        className="arena-canvas"
        onClick={() => {
          if (cameraMode === "fps" && !isShowingResults) {
            engineRef.current?.requestPointerLock();
          }
        }}
      />

      {isInMatch && (
        <ScoreHud
          score={localPlayer?.score ?? 0}
          rivals={remotePlayers}
          teams={
            mode === "teams" ? splitTeams([], teamScores, localTeam) : null
          }
          matchEndsAtMs={matchEndsAtMs}
          subscribePing={subscribePing}
        />
      )}

      {isLocalAlive && healthPct <= 40 && (
        <div
          className="low-health-vignette"
          style={{ opacity: (45 - healthPct) / 45 }}
          aria-hidden="true"
        />
      )}

      {isPointerLocked && hitDamage && (
        <div
          key={hitDamage.id}
          className={
            hitDamage.isHeadshot ? "hit-damage hit-damage-head" : "hit-damage"
          }
          aria-hidden="true"
        >
          {hitDamage.amount}
        </div>
      )}

      {isFighting && announcement && (
        <div key={announcement.id} className="kill-callout" role="status">
          {announcement.title && <strong>{announcement.title}</strong>}
          <span>{announcement.detail}</span>
        </div>
      )}

      {(isInMatch
        ? localPlayer?.isSpawnProtected
        : hasBots && isPlaying && lifecycle?.isProtected) && (
        <div className="status-chip">Spawn protected</div>
      )}

      {hasBots && isHudVisible && (
        <p className="warm-up-strip practice-score" role="status">
          Kills <strong>{practiceScore.kills}</strong>
          Deaths <strong>{practiceScore.deaths}</strong>
        </p>
      )}

      {isReconnecting && (
        <div className="reconnect-banner" role="alert">
          Connection lost. Reconnecting...
        </div>
      )}

      {!isShowingResults && cameraMode === "fps" && isPointerLocked && isSniperScope && (
        <div className="sniper-scope-overlay" aria-hidden="true">
          <div className="sniper-scope-ring" />
          <div className="sniper-scope-h" />
          <div className="sniper-scope-v" />
        </div>
      )}

      {isMultiplayerConnected && matchState === "COUNTDOWN" && countdownDisplay !== null && (
        <div className="match-countdown-overlay" role="status" aria-live="assertive">
          <div className="match-countdown-label">
            {describeGoal(mode)}
          </div>
          <div key={countdownDisplay} className="match-countdown-number">
            {countdownDisplay}
          </div>
        </div>
      )}

      {isMultiplayerConnected && (matchBanner || finalTitle) && (
        <p
          className={
            matchBanner === "Countdown cancelled"
              ? "match-banner match-banner-small"
              : finalTitle === "DEFEAT"
                ? "match-banner match-banner-defeat"
                : "match-banner"
          }
          role="status"
        >
          {finalTitle ?? matchBanner}
        </p>
      )}

      {(isMultiplayerConnected || hasBots) && !isShowingResults && killFeed.length > 0 && (
        <KillFeed
          entries={killFeed}
          localSessionId={localId}
          isTeammate={isTeammate}
          nameOf={nameOf}
        />
      )}

      {!isShowingResults && isMultiplayerConnected && isScoreboardOpen && (
        <Scoreboard
          players={players}
          localSessionId={localSessionId}
          mode={mode}
          teamScores={teamScores}
        />
      )}

      {cameraMode === "fps" && damageFlashActive && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            boxShadow: "inset 0 0 90px rgba(239, 68, 68, 0.7)",
          }}
        />
      )}

      {isPlaying && isFighting && (
        <FireMarks getPose={getPose} fire={fireRef.current} />
      )}

      {isPlaying && settings.miniMap && !showDebug && (
        <MiniMap
          getPose={getPose}
          getArena={getArena}
          fire={fireRef.current}
          getTeammates={getTeammates}
          layout={isTouch ? settings.touchLayout : null}
        />
      )}

      {!isShowingResults &&
        cameraMode === "fps" &&
        isInMatch &&
        !isScoreboardOpen &&
        localPlayer &&
        !localPlayer.isAlive && (
          <DeathScreen
            killer={killer}
            respawnSeconds={mpRespawnRemaining}
            respawnDelay={respawnDelay}
          />
        )}

      {cameraMode === "fps" &&
        !isMultiplayerConnected &&
        lifecycle &&
        lifecycle.state !== "ALIVE" && (
          <DeathScreen
            killer={hasBots ? killer : null}
            respawnSeconds={lifecycle.respawnRemainingSeconds}
            respawnDelay={GAME_CONFIG.respawnDelaySeconds}
          />
        )}

      {cameraMode === "fps" &&
        isPointerLocked &&
        lifecycle?.state === "ALIVE" &&
        aimedTarget && (
        <div className="target-health-hud" aria-label="Target Health">
          <div className="target-health-header">
            <span>{aimedTarget.label}</span>
            <span>
              {aimedTarget.currentHealth} / {aimedTarget.maxHealth} HP
            </span>
          </div>
          <div className="target-health-bar">
            <div
              className="target-health-fill"
              style={{
                width: `${(aimedTarget.currentHealth / aimedTarget.maxHealth) * 100}%`,
              }}
            />
          </div>
        </div>
      )}

      {!isShowingResults &&
        cameraMode === "fps" &&
        isPointerLocked &&
        (isMultiplayerConnected ? localPlayer?.isAlive : lifecycle?.state === "ALIVE") && (
          <Crosshair
            look={settings.crosshair}
            state={
              killMarkerActive
                ? "kill"
                : hitMarkerActive
                  ? "hit"
                  : isAiming
                    ? weaponState?.equipped?.id === "rail_sniper"
                      ? "scoped"
                      : "ads"
                    : null
            }
          />
        )}

      {showDebug && <div className="viewport-hud">
        <div className="env-status">
          <span className={`badge badge-env-${envStatus.source}`}>
            {envStatus.source === "glb"
              ? "GLB Loaded"
              : envStatus.source === "placeholder"
                ? "Placeholder Arena"
                : "Loading..."}
          </span>
          <span className="env-message">{envStatus.message}</span>
        </div>

        <div className="camera-controls">
          <button
            type="button"
            className={cameraMode === "fps" ? "preset-btn active" : "preset-btn"}
            onClick={() => handleModeChange("fps")}
          >
            FPS Mode
          </button>
          <button
            type="button"
            className={
              cameraMode === "orbit" ? "preset-btn active" : "preset-btn"
            }
            onClick={() => handleModeChange("orbit")}
          >
            Orbit Inspect
          </button>
        </div>

        {cameraMode === "orbit" ? (
          <>
            <div className="camera-controls">
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={
                    activePreset === preset.id
                      ? "preset-btn active"
                      : "preset-btn"
                  }
                  onClick={() => handlePresetClick(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="controls-hint">
              Drag to orbit · Scroll to zoom · Right-drag to pan
            </p>
          </>
        ) : (
          <div className="fps-hud-panel">
            <div className="fps-hud-row">
              <button
                type="button"
                className="preset-btn active"
                onClick={() => engineRef.current?.requestPointerLock()}
              >
                {isPointerLocked ? "Pointer Locked (ESC to release)" : "Click Canvas / Enter FPS"}
              </button>
            </div>

            {spawnNames.length > 0 && (
              <div className="camera-controls">
                {spawnNames.map((name, idx) => (
                  <button
                    key={name}
                    type="button"
                    className="preset-btn"
                    onClick={() => engineRef.current?.respawnAtIndex(idx)}
                  >
                    {`Spawn ${idx + 1}`}
                  </button>
                ))}
              </div>
            )}

            {import.meta.env.DEV && (
              <div className="camera-controls">
                <button
                  type="button"
                  className="preset-btn"
                  onClick={() => engineRef.current?.applyDevDamage(25)}
                >
                  Dev: -25 HP
                </button>
                <button
                  type="button"
                  className="preset-btn"
                  onClick={() => engineRef.current?.applyDevDamage(100)}
                >
                  Dev: Eliminate
                </button>
              </div>
            )}

            {telemetry && (
              <p className="controls-hint">
                Pos: ({telemetry.position.x}, {telemetry.position.y},{" "}
                {telemetry.position.z}) ·{" "}
                {telemetry.grounded ? "Grounded" : "Airborne"} ·{" "}
                {telemetry.crouching
                  ? "Crouch"
                  : telemetry.sprinting
                    ? "Sprint"
                    : "Walk"}{" "}
                ({telemetry.speed.toFixed(1)} u/s)
              </p>
            )}

            {import.meta.env.DEV && predictionDiag && (
              <p className="controls-hint">
                Net Pred · Sent: {predictionDiag.lastSentSequence ?? "—"} · Ack:{" "}
                {predictionDiag.lastAcknowledgedSequence} · Pending:{" "}
                {predictionDiag.pendingInputCount} · Err:{" "}
                {predictionDiag.predictionErrorDistance.toFixed(3)}m ·
                Reconciles: {predictionDiag.reconciliationCount}
              </p>
            )}

            {import.meta.env.DEV && remoteDiag && (
              <p className="controls-hint">
                Remote Interp · Players: {remoteDiag.remoteCount} · Buf:{" "}
                {remoteDiag.maxBufferSize} · Delay:{" "}
                {remoteDiag.interpolationDelayMs}ms · Underflows:{" "}
                {remoteDiag.totalUnderflows} · Age:{" "}
                {Math.round(remoteDiag.maxSnapshotAgeMs)}ms · Snaps:{" "}
                {remoteDiag.totalSnaps}
              </p>
            )}

          </div>
        )}
      </div>}

      {isPlaying && (
        <CombatHud
          health={health}
          healthPercent={healthPct}
          weapons={weaponState}
          bindings={settings.bindings}
          onSelectWeapon={
            isTouch ? (slot) => getTouchInput()?.selectWeapon(slot) : undefined
          }
          layout={isTouch ? settings.touchLayout : null}
        />
      )}

      {isTouch && isPointerLocked && !isShowingResults && cameraMode === "fps" && (
        <TouchControls
          getInput={getTouchInput}
          layout={settings.touchLayout}
          isAlive={isLocalAlive}
          isLowAmmo={
            weaponState?.equipped != null &&
            !weaponState.equipped.isReloading &&
            weaponState.equipped.reserveAmmo > 0 &&
            isLowOnAmmo(weaponState.equipped)
          }
          hasScoreboard={isInMatch}
          onScoreboard={setIsScoreboardOpen}
          onPause={() => engineRef.current?.exitPointerLock()}
        />
      )}
    </div>
  );
}
