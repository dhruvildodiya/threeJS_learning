import { GAME_CONFIG } from "@combat-zone/game-config";
import { PLAYER_NAME_MAX_LENGTH, type RoomSummary } from "@combat-zone/shared";
import { useState } from "react";
import type { GameSettings } from "../settings";

interface SettingsProps {
  readonly settings: GameSettings;
  readonly onChange: (settings: GameSettings) => void;
}

function SettingsSliders({ settings, onChange }: SettingsProps) {
  return (
    <div className="menu-settings">
      <label>
        <span>Mouse sensitivity</span>
        <input
          type="range"
          min={0.0005}
          max={0.006}
          step={0.0001}
          value={settings.sensitivity}
          onChange={(e) =>
            onChange({ ...settings, sensitivity: Number(e.target.value) })
          }
        />
        <output>{(settings.sensitivity * 1000).toFixed(1)}</output>
      </label>
      <label>
        <span>Volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.volume}
          onChange={(e) =>
            onChange({ ...settings, volume: Number(e.target.value) })
          }
        />
        <output>{Math.round(settings.volume * 100)}</output>
      </label>
      <div className="menu-toggle" role="group" aria-label="Graphics">
        <span>Graphics</span>
        {(["low", "high"] as const).map((quality) => (
          <button
            key={quality}
            type="button"
            className="secondary"
            aria-pressed={settings.graphics === quality}
            onClick={() => onChange({ ...settings, graphics: quality })}
          >
            {quality === "low" ? "Low" : "High"}
          </button>
        ))}
      </div>
    </div>
  );
}

const CONTROLS: readonly (readonly [string, string])[] = [
  ["WASD", "Move"],
  ["Shift", "Sprint (hold or tap)"],
  ["C", "Crouch (silent)"],
  ["Space", "Jump"],
  ["LMB / RMB", "Fire / Aim"],
  ["R", "Reload"],
  ["1-6 / Wheel", "Weapons"],
  ["Q", "Last weapon"],
  ["Tab", "Scoreboard"],
];

function ControlsList() {
  return (
    <dl className="menu-controls">
      {CONTROLS.map(([key, action]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{action}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface MainMenuProps extends SettingsProps {
  readonly isConnecting: boolean;
  readonly error: string | null;
  readonly onQuickPlay: () => void;
  readonly onCreateRoom: () => void;
  readonly onJoinRoom: (code: string) => void;
  readonly onPractice: () => void;
}

export function MainMenu({
  settings,
  onChange,
  isConnecting,
  error,
  onQuickPlay,
  onCreateRoom,
  onJoinRoom,
  onPractice,
}: MainMenuProps) {
  const [code, setCode] = useState("");
  return (
    <div className="menu-overlay">
      <div className="menu-card">
        <h1 className="menu-title">
          Combat <em>Zone</em>
        </h1>
        <p className="menu-tagline">
          Neon Outpost. {GAME_CONFIG.maxPlayersPerRoom} players. First to{" "}
          {GAME_CONFIG.matchScoreLimit}.
        </p>

        <label className="menu-field">
          <span>Callsign</span>
          <input
            type="text"
            value={settings.name}
            maxLength={PLAYER_NAME_MAX_LENGTH}
            placeholder="Rookie"
            onChange={(e) => onChange({ ...settings, name: e.target.value })}
          />
        </label>

        <button
          type="button"
          className="menu-primary"
          disabled={isConnecting}
          onClick={onQuickPlay}
        >
          {isConnecting ? "Connecting..." : "Play"}
        </button>
        <div className="menu-row">
          <button
            type="button"
            className="secondary"
            disabled={isConnecting}
            onClick={onCreateRoom}
          >
            New room
          </button>
          <button type="button" className="secondary" onClick={onPractice}>
            Practice range
          </button>
        </div>
        <form
          className="menu-row"
          onSubmit={(e) => {
            e.preventDefault();
            onJoinRoom(code);
          }}
        >
          <input
            type="text"
            aria-label="Room code"
            value={code}
            placeholder="Room code"
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            type="submit"
            className="secondary"
            disabled={isConnecting || !code.trim()}
          >
            Join
          </button>
        </form>

        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}

        <SettingsSliders settings={settings} onChange={onChange} />
        <ControlsList />
      </div>
    </div>
  );
}

export interface LobbyPanelProps {
  readonly room: RoomSummary;
  readonly onReady: (isReady: boolean) => void;
  readonly onLeave: () => void;
}

export function LobbyPanel({ room, onReady, onLeave }: LobbyPanelProps) {
  const [copied, setCopied] = useState(false);
  const isReady = room.localPlayer?.isReady ?? false;
  const emptySlots = Math.max(0, room.maxPlayers - room.playerCount);
  return (
    <div className="menu-overlay">
      <div className="menu-card">
        <h2>Lobby</h2>
        <button
          type="button"
          className="lobby-code"
          title="Copy room code"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(room.roomId)
              .then(() => setCopied(true));
          }}
        >
          <span>Room code</span>
          <strong>{room.roomId}</strong>
          <small>{copied ? "Copied" : "Click to copy"}</small>
        </button>
        <ul className="lobby-roster">
          {room.players.map((player) => (
            <li key={player.sessionId}>
              <span>
                {player.name}
                {player.sessionId === room.localPlayer?.sessionId && (
                  <span className="scoreboard-you-badge">YOU</span>
                )}
              </span>
              <span
                className={
                  player.isReady
                    ? "ready-pill ready-pill-yes"
                    : "ready-pill ready-pill-no"
                }
              >
                {player.isReady ? "Ready" : "Not ready"}
              </span>
            </li>
          ))}
          {Array.from({ length: emptySlots }, (_, i) => (
            <li key={`empty-${i}`} className="lobby-empty-slot">
              Open slot
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={isReady ? "secondary" : "menu-primary"}
          onClick={() => onReady(!isReady)}
        >
          {isReady ? "Cancel ready" : "Ready up"}
        </button>
        <p className="menu-hint">
          {room.playerCount < room.minPlayers
            ? "Share the room code. You need one more player."
            : "The match starts when everyone is ready."}
        </p>
        <button type="button" className="menu-link" onClick={onLeave}>
          Leave room
        </button>
      </div>
    </div>
  );
}

export interface PauseMenuProps extends SettingsProps {
  readonly isMatchLive: boolean;
  readonly onResume: () => void;
  readonly onLeave: () => void;
}

export function PauseMenu({
  settings,
  onChange,
  isMatchLive,
  onResume,
  onLeave,
}: PauseMenuProps) {
  return (
    <div className="menu-overlay">
      <div className="menu-card">
        <h2>{isMatchLive ? "Match in progress" : "Practice range"}</h2>
        <button type="button" className="menu-primary" onClick={onResume}>
          {isMatchLive ? "Click to fight" : "Start shooting"}
        </button>
        <SettingsSliders settings={settings} onChange={onChange} />
        <ControlsList />
        <button type="button" className="menu-link" onClick={onLeave}>
          {isMatchLive ? "Leave match" : "Back to menu"}
        </button>
      </div>
    </div>
  );
}
