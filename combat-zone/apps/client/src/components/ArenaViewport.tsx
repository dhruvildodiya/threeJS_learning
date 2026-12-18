import type { MovementInput, PlayerStateSnapshot } from "@combat-zone/shared";
import { useEffect, useRef, useState } from "react";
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
import type { TargetAimInfo } from "../targets/TrainingTargetManager";
import type { WeaponManagerSnapshot } from "../weapons/WeaponManager";

const PRESETS: readonly { id: CameraPreset; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "north", label: "North" },
  { id: "east", label: "East" },
  { id: "top", label: "Top" },
];

export interface ArenaViewportProps {
  remotePlayers?: readonly PlayerStateSnapshot[];
  localSessionId?: string | null;
  onMovementInput?: (input: MovementInput) => void;
}

export function ArenaViewport({
  remotePlayers = [],
  localSessionId = null,
  onMovementInput,
}: ArenaViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const onMovementInputRef = useRef(onMovementInput);
  onMovementInputRef.current = onMovementInput;
  const [cameraMode, setCameraMode] = useState<CameraMode>("fps");
  const [activePreset, setActivePreset] = useState<CameraPreset>("overview");
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [sensitivity, setSensitivity] = useState(0.0022);
  const [spawnNames, setSpawnNames] = useState<readonly string[]>([]);
  const [telemetry, setTelemetry] = useState<PlayerTelemetry | null>(null);
  const [weaponState, setWeaponState] = useState<WeaponManagerSnapshot | null>(
    null
  );
  const [hitMarkerActive, setHitMarkerActive] = useState(false);
  const [isAiming, setIsAiming] = useState(false);
  const [isSniperScope, setIsSniperScope] = useState(false);
  const [aimedTarget, setAimedTarget] = useState<TargetAimInfo | null>(null);
  const [lifecycle, setLifecycle] = useState<PlayerLifecycleSnapshot | null>(
    null
  );
  const hitTimerRef = useRef<number | null>(null);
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
      onPointerLockChange: setIsPointerLocked,
      onSpawnPointsLoaded: setSpawnNames,
      onTelemetry: setTelemetry,
      onWeaponChange: setWeaponState,
      onAimChange: (aiming, sniperScope) => {
        setIsAiming(aiming);
        setIsSniperScope(sniperScope);
      },
      onTargetAimChange: setAimedTarget,
      onPlayerLifecycleChange: setLifecycle,
      onMovementInput: (input) => {
        onMovementInputRef.current?.(input);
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
    void engine.start();

    return () => {
      if (hitTimerRef.current !== null) {
        window.clearTimeout(hitTimerRef.current);
        hitTimerRef.current = null;
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.syncRemotePlayers(remotePlayers, localSessionId);
  }, [remotePlayers, localSessionId]);

  const handleModeChange = (mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  };

  const handlePresetClick = (preset: CameraPreset) => {
    setActivePreset(preset);
    engineRef.current?.setCameraPreset(preset);
  };

  const handleSensitivityChange = (value: number) => {
    setSensitivity(value);
    engineRef.current?.setMouseSensitivity(value);
  };

  return (
    <div className="viewport-wrapper">
      <canvas
        ref={canvasRef}
        className="arena-canvas"
        onClick={() => {
          if (cameraMode === "fps") {
            engineRef.current?.requestPointerLock();
          }
        }}
      />

      {cameraMode === "fps" && isPointerLocked && isSniperScope && (
        <div className="sniper-scope-overlay" aria-hidden="true">
          <div className="sniper-scope-ring" />
          <div className="sniper-scope-h" />
          <div className="sniper-scope-v" />
        </div>
      )}

      {cameraMode === "fps" && lifecycle && lifecycle.state !== "ALIVE" && (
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

      {cameraMode === "fps" &&
        isPointerLocked &&
        lifecycle?.state === "ALIVE" && (
          <div
            className={
              hitMarkerActive
                ? "crosshair crosshair-hit"
                : isAiming
                  ? "crosshair crosshair-ads"
                  : "crosshair"
            }
            aria-hidden="true"
          />
        )}

      <div className="viewport-hud">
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

            <label className="sensitivity-row">
              <span>Mouse Sens: {(sensitivity * 1000).toFixed(1)}</span>
              <input
                type="range"
                min={0.0005}
                max={0.006}
                step={0.0001}
                value={sensitivity}
                onChange={(e) =>
                  handleSensitivityChange(Number(e.target.value))
                }
              />
            </label>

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

            <p className="controls-hint">
              WASD: Move · Shift: Sprint · Ctrl: Crouch · Space: Jump · LMB: Fire · RMB: Scope/ADS · R: Reload · 1-6: Weapon · Esc: Unlock
            </p>
          </div>
        )}
      </div>

      {cameraMode === "fps" && lifecycle && (
        <div className="player-health-hud" aria-label="Player Health">
          <div className="player-health-header">
            <span>HP</span>
            <span>
              {lifecycle.currentHealth} / {lifecycle.maxHealth}
            </span>
          </div>
          <div className="player-health-bar">
            <div
              className="player-health-fill"
              style={{
                width: `${(lifecycle.currentHealth / lifecycle.maxHealth) * 100}%`,
                backgroundColor:
                  lifecycle.currentHealth > 50
                    ? "#34d399"
                    : lifecycle.currentHealth > 25
                      ? "#fbbf24"
                      : "#ef4444",
              }}
            />
          </div>
        </div>
      )}

      {cameraMode === "fps" && weaponState?.equipped && (
        <div className="weapon-hud" aria-label="Equipped Weapon">
          <div className="weapon-active">
            <span className="weapon-slot-badge">
              [{weaponState.equipped.slot}]
            </span>
            <strong>{weaponState.equipped.name}</strong>
            <span
              className={
                weaponState.equipped.isEmpty
                  ? "weapon-ammo weapon-ammo-empty"
                  : "weapon-ammo"
              }
            >
              {weaponState.equipped.ammoInMagazine} /{" "}
              {weaponState.equipped.reserveAmmo}
            </span>
            {weaponState.equipped.isReloading && (
              <span className="weapon-reload-badge">
                Reloading{" "}
                {Math.round(weaponState.equipped.reloadProgress * 100)}%
              </span>
            )}
            {!weaponState.equipped.isReloading &&
              weaponState.equipped.isEmpty && (
                <span className="weapon-empty-badge">EMPTY (R)</span>
              )}
          </div>
          <div className="weapon-slots">
            {weaponState.weapons.map((weapon) => (
              <button
                key={weapon.id}
                type="button"
                className={
                  weapon.id === weaponState.equipped?.id
                    ? "preset-btn active"
                    : "preset-btn"
                }
                onClick={() => engineRef.current?.switchWeaponSlot(weapon.slot)}
              >
                {weapon.slot}. {weapon.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
