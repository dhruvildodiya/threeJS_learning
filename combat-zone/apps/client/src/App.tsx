import { useEffect, useMemo, useState } from "react";
import { GAME_CONFIG } from "@combat-zone/game-config";
import { ArenaViewport } from "./components/ArenaViewport";
import { GameClient, type GameClientSnapshot } from "./network/GameClient";

const STATUS_LABELS: Record<GameClientSnapshot["status"], string> = {
  disconnected: "Disconnected",
  connecting: "Connecting...",
  connected: "Connected",
  error: "Error",
};

export function App() {
  const client = useMemo(() => new GameClient(), []);
  const [snapshot, setSnapshot] = useState<GameClientSnapshot>(() =>
    client.getSnapshot()
  );
  const [roomIdInput, setRoomIdInput] = useState("");
  const [showArena, setShowArena] = useState(true);
  const [showNetworkPanel, setShowNetworkPanel] = useState(true);

  useEffect(() => {
    const unsubscribe = client.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      void client.disconnect();
    };
  }, [client]);

  const isConnecting = snapshot.status === "connecting";
  const isConnected = snapshot.status === "connected";

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <h1>Combat Zone</h1>
          <span className="phase-tag">Phase 1 — Three.js Arena</span>
        </div>

        <div className="top-bar-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => setShowArena((prev) => !prev)}
          >
            {showArena ? "Hide 3D Arena" : "Show 3D Arena"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setShowNetworkPanel((prev) => !prev)}
          >
            {showNetworkPanel ? "Hide Multiplayer" : "Show Multiplayer"}
          </button>
        </div>
      </header>

      <div className="workspace-layout">
        {showArena && (
          <section className="arena-stage" aria-label="3D Arena Viewport">
            <ArenaViewport
              remotePlayers={snapshot.room?.remotePlayers ?? []}
              localPlayer={snapshot.room?.localPlayer ?? null}
              ownerWeaponState={snapshot.ownerWeaponState}
              localSessionId={snapshot.sessionId}
              isMultiplayerConnected={isConnected}
              onMovementInput={(input) => {
                client.sendMovementInput(input);
              }}
              onWeaponSwitchRequest={(weaponId) => {
                client.sendWeaponSwitch(weaponId);
              }}
              onWeaponReloadRequest={() => {
                client.sendWeaponReload();
              }}
              onWeaponFireRequest={(request) => {
                client.sendWeaponFire(request);
              }}
              registerShotEventHandler={(handler) =>
                client.subscribeShotEvents(handler)
              }
              registerDamageEventHandler={(handler) =>
                client.subscribeDamageEvents(handler)
              }
            />
          </section>
        )}

        {showNetworkPanel && (
          <aside className="sidebar-panel">
            <section className="panel">
              <div className="status-row">
                <span className="label">Server Status</span>
                <span className={`badge badge-${snapshot.status}`}>
                  {STATUS_LABELS[snapshot.status]}
                </span>
              </div>

              <div className="actions">
                <button
                  type="button"
                  disabled={isConnecting || isConnected}
                  onClick={() => void client.joinOrCreate()}
                >
                  Connect to Game
                </button>

                <button
                  type="button"
                  disabled={isConnecting || isConnected}
                  onClick={() => void client.createRoom()}
                >
                  Create Room
                </button>

                <button
                  type="button"
                  className="secondary"
                  disabled={!isConnected}
                  onClick={() => void client.disconnect()}
                >
                  Disconnect
                </button>
              </div>

              <div className="join-row">
                <input
                  type="text"
                  value={roomIdInput}
                  onChange={(e) => setRoomIdInput(e.target.value)}
                  placeholder="Enter Room ID to join"
                  disabled={isConnecting || isConnected}
                />
                <button
                  type="button"
                  disabled={isConnecting || isConnected || !roomIdInput.trim()}
                  onClick={() => void client.joinById(roomIdInput)}
                >
                  Join Room
                </button>
              </div>

              {snapshot.error && (
                <div className="error-box" role="alert">
                  {snapshot.error}
                </div>
              )}
            </section>

            <section className="panel">
              <h2>Room State</h2>
              <dl className="details">
                <div>
                  <dt>Room ID</dt>
                  <dd>{snapshot.room?.roomId ?? "—"}</dd>
                </div>
                <div>
                  <dt>Your Session ID</dt>
                  <dd>{snapshot.sessionId ?? "—"}</dd>
                </div>
                <div>
                  <dt>Connected Players</dt>
                  <dd>
                    {snapshot.room
                      ? `${snapshot.room.playerCount} / ${snapshot.room.maxPlayers}`
                      : `0 / ${GAME_CONFIG.maxPlayersPerRoom}`}
                  </dd>
                </div>
                <div>
                  <dt>Last Event</dt>
                  <dd>{snapshot.lastEvent ?? "—"}</dd>
                </div>
              </dl>

              {snapshot.room && snapshot.room.players.length > 0 && (
                <div className="players-list">
                  <h3>
                    Players in Room (Remote:{" "}
                    {snapshot.room.remotePlayers.length})
                  </h3>
                  <ul>
                    {snapshot.room.players.map((player) => (
                      <li key={player.sessionId}>
                        <span>{player.sessionId}</span>
                        {player.sessionId === snapshot.sessionId && (
                          <span className="you-tag">(you)</span>
                        )}
                        <span>
                          {" "}
                          · {player.health} HP · (
                          {player.positionX.toFixed(0)},{" "}
                          {player.positionZ.toFixed(0)})
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="panel">
              <h2>Shared Game Config</h2>
              <dl className="details">
                <div>
                  <dt>Max Players / Room</dt>
                  <dd>{GAME_CONFIG.maxPlayersPerRoom}</dd>
                </div>
                <div>
                  <dt>Match Duration</dt>
                  <dd>{GAME_CONFIG.matchDurationSeconds}s</dd>
                </div>
                <div>
                  <dt>Starting Health</dt>
                  <dd>{GAME_CONFIG.startingHealth} HP</dd>
                </div>
                <div>
                  <dt>Respawn Delay</dt>
                  <dd>{GAME_CONFIG.respawnDelaySeconds}s</dd>
                </div>
              </dl>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}
