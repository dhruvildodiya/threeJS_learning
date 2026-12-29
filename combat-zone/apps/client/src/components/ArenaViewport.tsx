import { GAME_CONFIG, type WeaponId } from "@combat-zone/game-config";
import type {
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
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  DEFAULT_ARENA_MODEL_URL,
  type EnvironmentStatus,
} from "../engine/EnvironmentManager";
import {
  GameEngine,
  type CameraMode,
  type CameraPreset,
} from "../engine/GameEngine";
import type { PlayerTelemetry } from "../player/PlayerController";
import type { PlayerLifecycleSnapshot } from "../player/PlayerLifecycle";
import type { PredictionDiagnostics } from "../player/PredictionReconciler";
import {
  CombatEventTracker,
  computeDamageIndicatorAngle,
} from "../players/combatEventUtils";
import type { RemoteInterpolationDiagnostics } from "../players/RemotePlayerManager";
import {
  addKillFeedEntry,
  formatPlayerName,
  formatWeaponName,
  pruneKillFeedEntries,
  sortScoreboardPlayers,
  type KillFeedEntry,
} from "../players/scoreboardUtils";
import { KillAnnouncer } from "../players/killAnnouncer";
import { estimateServerNow } from "../players/serverClock";
import type { GameSettings } from "../settings";
import { shouldShowMatchResults } from "../players/matchResultsUtils";
import type { TargetAimInfo } from "../targets/TrainingTargetManager";
import type { WeaponManagerSnapshot } from "../weapons/WeaponManager";
import { MatchResultsScreen } from "./MatchResultsScreen";
import { MatchTimerHud } from "./MatchTimerHud";

const PRESETS: readonly { id: CameraPreset; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "north", label: "North" },
  { id: "east", label: "East" },
  { id: "top", label: "Top" },
];

/** The few engine controls the menus need. */
export interface EngineApi {
  requestPointerLock(): void;
}

interface Announcement {
  readonly id: number;
  readonly title: string | null;
  readonly detail: string;
}

export interface ArenaViewportProps {
  engineApiRef: RefObject<EngineApi | null>;
  settings: GameSettings;
  onPointerLockChange: (locked: boolean) => void;
  isHudVisible: boolean;
  isReconnecting?: boolean;
  serverTick?: number | null;
  lobbyReturnAtMs?: number;
  onLeave?: () => void;
  players?: readonly PlayerStateSnapshot[];
  remotePlayers?: readonly PlayerStateSnapshot[];
  localPlayer?: PlayerStateSnapshot | null;
  ownerWeaponState?: OwnerWeaponStateSnapshot | null;
  localSessionId?: string | null;
  isMultiplayerConnected?: boolean;
  matchState?: MatchState;
  countdownEndsAtMs?: number;
  matchEndsAtMs?: number;
  matchResult?: MatchResult | null;
  rematchVoteCount?: number;
  rematchRequiredVotes?: number;
  canRematch?: boolean;
  onRematchVote?: (vote: boolean) => void;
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
  onPointerLockChange,
  isHudVisible,
  isReconnecting = false,
  serverTick = null,
  lobbyReturnAtMs = 0,
  onLeave,
  players = [],
  remotePlayers = [],
  localPlayer = null,
  ownerWeaponState = null,
  localSessionId = null,
  isMultiplayerConnected = false,
  matchState = "WAITING",
  countdownEndsAtMs = 0,
  matchEndsAtMs = 0,
  matchResult = null,
  rematchVoteCount = 0,
  rematchRequiredVotes = 0,
  canRematch = false,
  onRematchVote,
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
  const [hitDamage, setHitDamage] = useState<{
    id: number;
    amount: number;
    isHeadshot: boolean;
  } | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [killedBy, setKilledBy] = useState<string | null>(null);
  const announcerRef = useRef(new KillAnnouncer());
  const playersRef = useRef(players);
  playersRef.current = players;
  const onPointerLockChangeRef = useRef(onPointerLockChange);
  onPointerLockChangeRef.current = onPointerLockChange;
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
  const [damageIndicatorAngle, setDamageIndicatorAngle] = useState<
    number | null
  >(null);
  const [mpRespawnRemaining, setMpRespawnRemaining] = useState(0);
  const [countdownDisplay, setCountdownDisplay] = useState<number | null>(null);
  const [matchBanner, setMatchBanner] = useState<
    "GO!" | "Countdown cancelled" | "TIME UP" | "SCORE LIMIT REACHED" | null
  >(null);
  const [killFeed, setKillFeed] = useState<KillFeedEntry[]>([]);
  const [isScoreboardOpen, setIsScoreboardOpen] = useState(false);
  const showMatchResults = shouldShowMatchResults(
    isMultiplayerConnected,
    matchState,
    matchResult
  );
  const hitTimerRef = useRef<number | null>(null);
  const killTimerRef = useRef<number | null>(null);
  const damageTimerRef = useRef<number | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const prevMatchStateRef = useRef<MatchState>(matchState);
  const matchStateRef = useRef<MatchState>(matchState);
  matchStateRef.current = matchState;
  const uiEventTrackerRef = useRef(new CombatEventTracker());
  const localSessionIdRef = useRef(localSessionId);
  localSessionIdRef.current = localSessionId;
  const localPlayerRef = useRef(localPlayer);
  localPlayerRef.current = localPlayer;
  const [envStatus, setEnvStatus] = useState<EnvironmentStatus>({
    source: "loading",
    modelUrl: DEFAULT_ARENA_MODEL_URL,
    message: `Loading ${DEFAULT_ARENA_MODEL_URL}...`,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const engine = new GameEngine(canvas, {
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
    engineRef.current?.setMouseSensitivity(settings.sensitivity);
    engineRef.current?.setMasterVolume(settings.volume);
    engineRef.current?.setGraphicsQuality(settings.graphics);
  }, [
    settings.sensitivity,
    settings.volume,
    settings.graphics,
    envStatus,
  ]);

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
      matchState === "WAITING" || matchState === "COUNTDOWN"
        ? []
        : remotePlayers,
      localSessionId,
      serverTick
    );
  }, [remotePlayers, localSessionId, serverTick, matchState]);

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
      setKilledBy(null);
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
    } else if (prev === "IN_PROGRESS" && matchState === "FINISHED") {
      if (matchResult !== null) {
        if (bannerTimerRef.current !== null) {
          window.clearTimeout(bannerTimerRef.current);
          bannerTimerRef.current = null;
        }
        setMatchBanner(null);
      } else {
        setMatchBanner("TIME UP");
        if (bannerTimerRef.current !== null) {
          window.clearTimeout(bannerTimerRef.current);
        }
        bannerTimerRef.current = window.setTimeout(() => {
          setMatchBanner(null);
          bannerTimerRef.current = null;
        }, 2400);
      }
    } else if (prev === "FINISHED" && matchState === "WAITING") {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      setMatchBanner(null);
      setKillFeed([]);
      setDamageFlashActive(false);
      setDamageIndicatorAngle(null);
      setHitMarkerActive(false);
      setKillMarkerActive(false);
      setMpRespawnRemaining(0);
      setIsScoreboardOpen(false);
      uiEventTrackerRef.current.reset();
    } else if (matchState === "FINISHED" && matchResult !== null) {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      setMatchBanner(null);
    }
  }, [isMultiplayerConnected, matchState, matchResult]);

  useEffect(() => {
    if (!showMatchResults) {
      return;
    }
    setIsScoreboardOpen(false);
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }, [showMatchResults]);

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

  useEffect(() => {
    if (!registerShotEventHandler) {
      return;
    }
    return registerShotEventHandler((event) => {
      engineRef.current?.handleRemoteShotEvent(event);
    });
  }, [registerShotEventHandler]);

  useEffect(() => {
    if (!registerDamageEventHandler) {
      return;
    }
    return registerDamageEventHandler((event) => {
      if (matchStateRef.current !== "IN_PROGRESS") {
        return;
      }
      const lp = localPlayerRef.current;
      const isLocalAlive = lp ? lp.isAlive : true;
      if (!uiEventTrackerRef.current.shouldProcessDamage(event, isLocalAlive)) {
        return;
      }
      setDamageFlashActive(true);
      engineRef.current?.playHurt();
      if (
        lp &&
        event.sourceX !== undefined &&
        event.sourceZ !== undefined
      ) {
        setDamageIndicatorAngle(
          computeDamageIndicatorAngle(
            event.sourceX,
            event.sourceZ,
            lp.positionX,
            lp.positionZ,
            lp.yaw
          )
        );
      } else {
        setDamageIndicatorAngle(null);
      }
      if (damageTimerRef.current !== null) {
        window.clearTimeout(damageTimerRef.current);
      }
      damageTimerRef.current = window.setTimeout(() => {
        setDamageFlashActive(false);
        setDamageIndicatorAngle(null);
        damageTimerRef.current = null;
      }, 220);
    });
  }, [registerDamageEventHandler]);

  useEffect(() => {
    if (!registerHitConfirmEventHandler) {
      return;
    }
    return registerHitConfirmEventHandler((event) => {
      if (matchStateRef.current !== "IN_PROGRESS") {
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
    });
  }, [registerHitConfirmEventHandler]);

  useEffect(() => {
    if (!registerEliminationEventHandler) {
      return;
    }
    return registerEliminationEventHandler((event) => {
      if (matchStateRef.current !== "IN_PROGRESS") {
        return;
      }
      const nowMs = Date.now();
      setKillFeed((prev) => addKillFeedEntry(prev, event, nowMs));
      const nameOf = (sessionId: string) =>
        playersRef.current.find((p) => p.sessionId === sessionId)?.name ||
        formatPlayerName(sessionId);
      if (event.attackerSessionId === localSessionIdRef.current) {
        setAnnouncement({
          id: nowMs,
          title: announcerRef.current.registerKill(nowMs),
          detail: `${event.isHeadshot ? "Headshot" : "Eliminated"}: ${nameOf(event.eliminatedSessionId)}`,
        });
      }
      if (event.eliminatedSessionId === localSessionIdRef.current) {
        announcerRef.current.registerDeath();
        setKilledBy(
          `${nameOf(event.attackerSessionId)} · ${formatWeaponName(event.weaponId)}`
        );
      }
      if (
        localSessionIdRef.current &&
        event.eliminatedSessionId === localSessionIdRef.current
      ) {
        setMpRespawnRemaining(event.respawnDelaySeconds ?? 3);
      }
    });
  }, [registerEliminationEventHandler]);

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
      setDamageIndicatorAngle(null);
      setHitMarkerActive(false);
      setKillMarkerActive(false);
      setMpRespawnRemaining(0);
      uiEventTrackerRef.current.reset();
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Tab") {
        return;
      }
      if (showMatchResults) {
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

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Tab") {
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

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isMultiplayerConnected, showMatchResults]);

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
        setDamageIndicatorAngle(null);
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
    players.find((p) => p.sessionId === sessionId)?.name ||
    formatPlayerName(sessionId);
  const bestRivalScore = remotePlayers.reduce(
    (best, p) => Math.max(best, p.score),
    0
  );
  const isInMatch = isMultiplayerConnected && matchState === "IN_PROGRESS";
  const health = isMultiplayerConnected
    ? (localPlayer?.health ?? 0)
    : (lifecycle?.currentHealth ?? 0);
  const maxHealth = isMultiplayerConnected
    ? (localPlayer?.maxHealth ?? GAME_CONFIG.startingHealth)
    : (lifecycle?.maxHealth ?? GAME_CONFIG.startingHealth);
  const healthPct = Math.max(0, Math.min(100, (health / maxHealth) * 100));
  const isLocalAlive = isMultiplayerConnected
    ? (localPlayer?.isAlive ?? false)
    : lifecycle?.state === "ALIVE";

  return (
    <div className="viewport-wrapper">
      <canvas
        ref={canvasRef}
        className="arena-canvas"
        onClick={() => {
          if (cameraMode === "fps" && !showMatchResults) {
            engineRef.current?.requestPointerLock();
          }
        }}
      />

      {isInMatch && (
        <div className="score-hud" aria-label="Score">
          <span className="score-hud-you">{localPlayer?.score ?? 0}</span>
          <span className="score-hud-goal">
            first to {GAME_CONFIG.matchScoreLimit}
          </span>
          <span className="score-hud-rival">{bestRivalScore}</span>
        </div>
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

      {isInMatch && announcement && (
        <div key={announcement.id} className="kill-callout" role="status">
          {announcement.title && <strong>{announcement.title}</strong>}
          <span>{announcement.detail}</span>
        </div>
      )}

      {isInMatch && localPlayer?.isSpawnProtected && (
        <div className="status-chip">Spawn protected</div>
      )}

      {isReconnecting && (
        <div className="reconnect-banner" role="alert">
          Connection lost. Reconnecting...
        </div>
      )}

      {!showMatchResults && cameraMode === "fps" && isPointerLocked && isSniperScope && (
        <div className="sniper-scope-overlay" aria-hidden="true">
          <div className="sniper-scope-ring" />
          <div className="sniper-scope-h" />
          <div className="sniper-scope-v" />
        </div>
      )}

      {isMultiplayerConnected && (
        <MatchTimerHud
          isActive={matchState === "IN_PROGRESS"}
          matchEndsAtMs={matchEndsAtMs}
        />
      )}

      {isMultiplayerConnected && matchState === "COUNTDOWN" && countdownDisplay !== null && (
        <div className="match-countdown-overlay" role="status" aria-live="assertive">
          <div className="match-countdown-label">Match Starting</div>
          <div className="match-countdown-number">{countdownDisplay}</div>
        </div>
      )}

      {!showMatchResults && isMultiplayerConnected && matchBanner && (
        <div
          className={
            matchBanner === "GO!"
              ? "match-banner match-banner-go"
              : matchBanner === "TIME UP" ||
                  matchBanner === "SCORE LIMIT REACHED"
                ? "match-banner match-banner-timeup"
                : "match-banner match-banner-cancelled"
          }
          role="status"
          aria-live="polite"
        >
          {matchBanner}
        </div>
      )}

      {isMultiplayerConnected && killFeed.length > 0 && (
        <aside className="kill-feed" aria-label="Kill Feed" aria-live="polite">
          {killFeed.map((entry) => {
            const isLocalKill =
              localSessionId !== null &&
              entry.attackerSessionId === localSessionId;
            const isLocalDeath =
              localSessionId !== null &&
              entry.eliminatedSessionId === localSessionId;
            const itemClass = isLocalKill
              ? "kill-feed-item kill-feed-item-local-kill"
              : isLocalDeath
                ? "kill-feed-item kill-feed-item-local-death"
                : "kill-feed-item";
            return (
              <div key={entry.id} className={itemClass}>
                <span className="kill-feed-player">
                  {nameOf(entry.attackerSessionId)}
                </span>
                <span className="kill-feed-weapon">{entry.weaponName}
                  {entry.isHeadshot && " · Headshot"}
                </span>
                <span className="kill-feed-player">
                  {nameOf(entry.eliminatedSessionId)}
                </span>
              </div>
            );
          })}
        </aside>
      )}

      {!showMatchResults && isMultiplayerConnected && isScoreboardOpen && (() => {
        const roster =
          players.length > 0
            ? players
            : localPlayer
              ? [localPlayer, ...remotePlayers]
              : remotePlayers;
        const sorted = sortScoreboardPlayers(roster);
        return (
          <div className="scoreboard-overlay" role="dialog" aria-label="Scoreboard">
            <div className="scoreboard-panel">
              <div className="scoreboard-header">
                <span className="scoreboard-title">Neon Outpost · FFA</span>
                <span className="scoreboard-subtitle">Hold Tab</span>
              </div>
              <table className="scoreboard-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th className="num">Kills</th>
                    <th className="num">Deaths</th>
                    <th className="num">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="scoreboard-empty">
                        No players connected
                      </td>
                    </tr>
                  ) : (
                    sorted.map((player) => {
                      const isLocal =
                        localSessionId !== null &&
                        player.sessionId === localSessionId;
                      return (
                        <tr
                          key={player.sessionId}
                          className={
                            isLocal ? "scoreboard-row-local" : undefined
                          }
                        >
                          <td className="scoreboard-player-cell">
                            {player.name || formatPlayerName(player.sessionId)}
                            {isLocal && (
                              <span className="scoreboard-you-badge">YOU</span>
                            )}
                          </td>
                          <td className="num">{player.kills}</td>
                          <td className="num">{player.deaths}</td>
                          <td className="num scoreboard-score">
                            {player.score}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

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

      {cameraMode === "fps" && damageIndicatorAngle !== null && (
        <div
          className="damage-direction-ring"
          aria-hidden="true"
          style={{ transform: `translate(-50%, -50%) rotate(${damageIndicatorAngle}deg)` }}
        >
          <div className="damage-direction-arc" />
        </div>
      )}

      {!showMatchResults &&
        cameraMode === "fps" &&
        isMultiplayerConnected &&
        localPlayer &&
        !localPlayer.isAlive && (
          <div className="death-overlay" role="status" aria-live="polite">
            <h2>ELIMINATED</h2>
            {killedBy && <p className="death-killer">by {killedBy}</p>}
            {mpRespawnRemaining > 0 && (
              <p>
                Respawning in {Math.ceil(mpRespawnRemaining * 10) / 10}s...
              </p>
            )}
          </div>
        )}

      {cameraMode === "fps" &&
        !isMultiplayerConnected &&
        lifecycle &&
        lifecycle.state !== "ALIVE" && (
          <div className="death-overlay" role="status" aria-live="polite">
            <h2>ELIMINATED</h2>
            <p>
              Respawning in{" "}
              {Math.ceil(lifecycle.respawnRemainingSeconds * 10) / 10}s...
            </p>
          </div>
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

      {!showMatchResults &&
        cameraMode === "fps" &&
        isPointerLocked &&
        (isMultiplayerConnected ? localPlayer?.isAlive : lifecycle?.state === "ALIVE") && (
          <div
            className={
              killMarkerActive
                ? "crosshair crosshair-kill"
                : hitMarkerActive
                  ? "crosshair crosshair-hit"
                  : isAiming
                    ? weaponState?.equipped?.id === "rail_sniper"
                      ? "crosshair crosshair-hidden"
                      : "crosshair crosshair-ads"
                    : "crosshair"
            }
            aria-hidden="true"
          >
            <i /><i /><i /><i />
          </div>
        )}

      {showMatchResults && matchResult && (
        <MatchResultsScreen
          matchResult={matchResult}
          localSessionId={localSessionId}
          rematchVoteCount={rematchVoteCount}
          rematchRequiredVotes={rematchRequiredVotes}
          canRematch={canRematch}
          localHasVotedRematch={localPlayer?.rematchVote ?? false}
          onRematchVote={onRematchVote}
          lobbyReturnAtMs={lobbyReturnAtMs}
          onLeave={onLeave}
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

      {isHudVisible && !showMatchResults && cameraMode === "fps" && (
        <div className="combat-hud">
          <div className="hud-health" aria-label="Player Health">
            <strong className={healthPct <= 30 ? "hud-danger" : undefined}>
              {Math.ceil(health)}
            </strong>
            <div className="hud-health-bar">
              <div
                className={
                  healthPct <= 30 ? "hud-health-fill hud-danger" : "hud-health-fill"
                }
                style={{ width: `${healthPct}%` }}
              />
            </div>
          </div>

          {weaponState?.equipped && (
            <div className="hud-weapon" aria-label="Equipped Weapon">
              <div className="hud-ammo">
                <strong
                  className={
                    weaponState.equipped.ammoInMagazine <=
                    weaponState.equipped.definition.magazineSize * 0.25
                      ? "hud-danger"
                      : undefined
                  }
                >
                  {weaponState.equipped.ammoInMagazine}
                </strong>
                <span>/ {weaponState.equipped.reserveAmmo}</span>
              </div>
              <div className="hud-weapon-name">{weaponState.equipped.name}</div>
              <ol className="hud-slots">
                {weaponState.weapons.map((weapon) => (
                  <li
                    key={weapon.id}
                    className={
                      weapon.id === weaponState.equipped?.id
                        ? "hud-slot-active"
                        : undefined
                    }
                  >
                    {weapon.slot}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {weaponState?.equipped?.isReloading && (
            <div className="hud-reload" aria-label="Reloading">
              <div
                style={{
                  width: `${weaponState.equipped.reloadProgress * 100}%`,
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
