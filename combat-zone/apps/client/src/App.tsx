import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArenaViewport, type EngineApi } from "./components/ArenaViewport";
import { LobbyPanel, MainMenu, PauseMenu } from "./components/GameMenus";
import { GameClient, type GameClientSnapshot } from "./network/GameClient";
import { loadSettings, saveSettings, type GameSettings } from "./settings";

export function App() {
  const client = useMemo(() => new GameClient(), []);
  const [snapshot, setSnapshot] = useState<GameClientSnapshot>(() =>
    client.getSnapshot()
  );
  const [settings, setSettings] = useState<GameSettings>(loadSettings);
  const [isPracticing, setIsPracticing] = useState(false);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const engineApiRef = useRef<EngineApi | null>(null);

  useEffect(() => {
    const unsubscribe = client.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      void client.disconnect();
    };
  }, [client]);

  const updateSettings = useCallback((next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const { room } = snapshot;
  const isConnected = snapshot.status === "connected" && room !== null;
  const matchState = room?.matchState ?? "WAITING";
  const isInLobby = isConnected && matchState === "WAITING";
  const isMatchLive = isConnected && matchState === "IN_PROGRESS";

  const enterGame = () => engineApiRef.current?.requestPointerLock();
  const leaveRoom = () => void client.disconnect();
  const startOnline = (connect: () => Promise<void>) => {
    setIsPracticing(false);
    void connect();
  };

  return (
    <div className="app-shell">
      <ArenaViewport
        engineApiRef={engineApiRef}
        settings={settings}
        onPointerLockChange={setIsPointerLocked}
        isHudVisible={(isConnected && !isInLobby) || isPracticing}
        isReconnecting={snapshot.isReconnecting}
        players={room?.players ?? []}
        remotePlayers={room?.remotePlayers ?? []}
        localPlayer={room?.localPlayer ?? null}
        ownerWeaponState={snapshot.ownerWeaponState}
        localSessionId={snapshot.sessionId}
        isMultiplayerConnected={isConnected}
        matchState={matchState}
        serverTick={room?.serverTick ?? null}
        lobbyReturnAtMs={room?.lobbyReturnAtMs ?? 0}
        countdownEndsAtMs={room?.countdownEndsAtMs ?? 0}
        matchEndsAtMs={room?.matchEndsAtMs ?? 0}
        matchResult={room?.matchResult ?? null}
        rematchVoteCount={room?.rematchVoteCount ?? 0}
        rematchRequiredVotes={room?.rematchRequiredVotes ?? 0}
        canRematch={room?.canRematch ?? false}
        onLeave={leaveRoom}
        onRematchVote={(vote) => {
          client.sendRematchVote(vote);
        }}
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
        registerEliminationEventHandler={(handler) =>
          client.subscribeEliminationEvents(handler)
        }
        registerRespawnEventHandler={(handler) =>
          client.subscribeRespawnEvents(handler)
        }
        registerHitConfirmEventHandler={(handler) =>
          client.subscribeHitConfirmEvents(handler)
        }
      />

      {!isConnected && !isPracticing && (
        <MainMenu
          settings={settings}
          onChange={updateSettings}
          isConnecting={snapshot.status === "connecting"}
          error={snapshot.error}
          onQuickPlay={() =>
            startOnline(() => client.joinOrCreate(settings.name))
          }
          onCreateRoom={() =>
            startOnline(() => client.createRoom(settings.name))
          }
          onJoinRoom={(code) =>
            startOnline(() => client.joinById(code, settings.name))
          }
          onPractice={() => {
            setIsPracticing(true);
            enterGame();
          }}
        />
      )}

      {isInLobby && !isPointerLocked && (
        <LobbyPanel
          room={room}
          onReady={(isReady) => {
            client.sendReadyState(isReady);
          }}
          onLeave={leaveRoom}
        />
      )}

      {!isPointerLocked && (isMatchLive || (isPracticing && !isConnected)) && (
        <PauseMenu
          settings={settings}
          onChange={updateSettings}
          isMatchLive={isMatchLive}
          onResume={enterGame}
          onLeave={() => {
            setIsPracticing(false);
            leaveRoom();
          }}
        />
      )}
    </div>
  );
}
