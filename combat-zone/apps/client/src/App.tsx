import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArenaViewport, type EngineApi } from "./components/ArenaViewport";
import { readInvite, showRoomInAddress } from "./components/menus/inviteLink";
import type { SubscribePing } from "./components/hud/PingHud";
import { Lobby, describeWait } from "./components/menus/Lobby";
import { PauseMenu } from "./components/menus/PauseMenu";
import { Results } from "./components/menus/Results";
import { useEscapeInFullscreen } from "./components/menus/fullscreen";
import { useMenuSounds } from "./components/menus/useMenuSounds";
import { TitleScreen } from "./components/menus/TitleScreen";
import type { MenuSound } from "./audio/menuSounds";
import { resolveMatchResultHeader } from "./players/matchResultsUtils";
import { lineUp } from "./players/teams";
import type { StageView } from "./engine/MenuStage";
import {
  GameClient,
  type GameClientSnapshot,
  type PlayerProfile,
} from "./network/GameClient";
import { ARENA_IDS, type ArenaId } from "@combat-zone/game-config";
import type { MatchResult, RoomSummary } from "@combat-zone/shared";
import { loadSettings, saveSettings, type GameSettings } from "./settings";
import { fillPhoneScreen, useIsTouch } from "./touch";
import { useGyro } from "./components/menus/useGyro";

function lobbyStage(room: RoomSummary): StageView {
  return {
    layout: "lobby",
    slots: room.maxPlayers,
    members: lineUp(room).map((player) => ({
      key: player.sessionId,
      characterId: player.characterId,
      weaponId: "pulse_rifle",
      isReady: player.isReady && player.isConnected,
    })),
  };
}

/** Everyone still here, with the winner out in front. */
function resultsStage(room: RoomSummary, matchResult: MatchResult): StageView {
  const members = matchResult.players.flatMap(({ sessionId }) => {
    const player = room.players.find((p) => p.sessionId === sessionId);
    return player
      ? {
          key: sessionId,
          characterId: player.characterId,
          weaponId: "pulse_rifle" as const,
          isReady: player.rematchVote,
          isInFront: matchResult.winnerIds.includes(sessionId),
        }
      : [];
  });
  const [first, second, ...rest] = members;
  return {
    layout: "lobby",
    slots: members.length,
    // Like a podium: the winner in the middle once there are enough players.
    members: matchResult.teamScores
      ? [...members].sort((a, b) => Number(b.isInFront) - Number(a.isInFront))
      : rest.length > 0
        ? [second, first, ...rest]
        : members,
  };
}

/** Lets the last kill land before the results take over the screen. */
const RESULTS_DELAY_MS = 1800;

function titleStage(characterId: number): StageView {
  return {
    layout: "title",
    slots: 1,
    members: [
      { key: "hero", characterId, weaponId: "pulse_rifle", isReady: false },
    ],
  };
}

export function App() {
  const client = useMemo(() => new GameClient(), []);
  const subscribePing = useCallback<SubscribePing>(
    (listener) => client.subscribePing(listener),
    [client]
  );
  const [snapshot, setSnapshot] = useState<GameClientSnapshot>(() =>
    client.getSnapshot()
  );
  const [settings, setSettings] = useState<GameSettings>(loadSettings);
  const isTouch = useIsTouch();
  useGyro(isTouch && settings.gyro.mode !== "off");
  const [isPracticing, setIsPracticing] = useState(false);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [readyArena, setReadyArena] = useState<ArenaId | null>(null);
  const [invitedTo, setInvitedTo] = useState<string | null>(readInvite);
  /** Whether the player has taken control since this match began. */
  const [hasEnteredMatch, setHasEnteredMatch] = useState(false);
  const engineApiRef = useRef<EngineApi | null>(null);

  useEffect(() => {
    const unsubscribe = client.subscribe(setSnapshot);
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted) {
        client.leaveBeforeUnload();
      }
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      unsubscribe();
      void client.disconnect();
    };
  }, [client]);

  const updateSettings = useCallback((next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const playSound = useCallback((sound: MenuSound) => {
    engineApiRef.current?.playMenuSound(sound);
  }, []);
  useMenuSounds(playSound);
  useEscapeInFullscreen();

  const { room } = snapshot;
  const arena = room?.arena ?? settings.practice.arena;
  const isArenaReady = readyArena === arena;
  const isConnected = snapshot.status === "connected" && room !== null;
  const matchState = room?.matchState ?? "WAITING";
  const isInLobby = isConnected && matchState === "WAITING";
  const isMatchLive = isConnected && matchState === "IN_PROGRESS";

  const isStarting = isConnected && matchState === "COUNTDOWN";
  /** Ready players run around offline until the countdown takes them over. */
  const isWarmingUp = isInLobby && isPointerLocked;
  const isAtTitle = !isConnected && !isPracticing;

  const matchResult = room?.matchResult ?? null;
  const isFinished =
    isConnected && matchState === "FINISHED" && matchResult !== null;
  const [isResultsDelayOver, setIsResultsDelayOver] = useState(false);
  useEffect(() => {
    if (!isFinished) {
      setIsResultsDelayOver(false);
      return;
    }
    const timer = window.setTimeout(
      () => setIsResultsDelayOver(true),
      RESULTS_DELAY_MS
    );
    return () => window.clearTimeout(timer);
  }, [isFinished]);
  const isShowingResults = isFinished && isResultsDelayOver;

  const resultVariant =
    isFinished && matchResult
      ? resolveMatchResultHeader(matchResult, snapshot.sessionId).variant
      : null;
  useEffect(() => {
    if (resultVariant === "VICTORY") {
      playSound("victory");
    } else if (resultVariant === "DEFEAT") {
      playSound("defeat");
    }
  }, [resultVariant, playSound]);

  // Worth hearing: whoever waits in the lobby is often looking elsewhere.
  const lobbyCount = isInLobby ? room.playerCount : 0;
  const lastLobbyCountRef = useRef(0);
  useEffect(() => {
    if (lastLobbyCountRef.current > 0 && lobbyCount > lastLobbyCountRef.current) {
      playSound("playerJoined");
    }
    lastLobbyCountRef.current = lobbyCount;
  }, [lobbyCount, playSound]);

  const stage = isAtTitle
    ? titleStage(settings.characterId)
    : isShowingResults
      ? resultsStage(room, matchResult)
    : isInLobby && !isPointerLocked
      ? lobbyStage(room)
      : null;
  // The room updates many times a second; the line-up only rarely changes.
  const stageKey = JSON.stringify(stage);
  const stageView = useMemo(
    () => JSON.parse(stageKey) as StageView | null,
    [stageKey]
  );

  const isMatchOn = isStarting || isMatchLive;
  useEffect(() => {
    if (!isMatchOn) {
      setHasEnteredMatch(false);
    } else if (isPointerLocked) {
      setHasEnteredMatch(true);
    }
  }, [isMatchOn, isPointerLocked]);

  const roomCode = room?.roomId ?? null;
  const wasInRoomRef = useRef(false);
  useEffect(() => {
    if (roomCode) {
      wasInRoomRef.current = true;
      setInvitedTo(null);
      showRoomInAddress(roomCode);
    } else if (wasInRoomRef.current) {
      wasInRoomRef.current = false;
      showRoomInAddress(null);
    }
  }, [roomCode]);

  // Someone waiting in another tab sees it start.
  const pageTitle = isStarting
    ? "Match starting!"
    : isInLobby
      ? describeWait(room)
      : null;
  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} | Combat Zone` : "Combat Zone";
  }, [pageTitle]);

  const isPaused =
    !isPointerLocked &&
    ((isMatchOn && hasEnteredMatch) || (isPracticing && !isConnected));

  const fillScreen = () => {
    if (isTouch) {
      fillPhoneScreen();
    }
  };
  const enterGame = () => {
    fillScreen();
    engineApiRef.current?.requestPointerLock();
  };
  // Only a mouse needs a click before the browser hands over control.
  const canJustStart =
    isTouch && isMatchOn && !isPointerLocked && !hasEnteredMatch;
  useEffect(() => {
    if (canJustStart) {
      engineApiRef.current?.requestPointerLock();
    }
  }, [canJustStart]);
  // A match can start without a tap, and only a tap may fill the screen.
  useEffect(() => {
    if (!isTouch || !isMatchOn) {
      return;
    }
    window.addEventListener("pointerup", fillPhoneScreen, { once: true });
    return () => window.removeEventListener("pointerup", fillPhoneScreen);
  }, [isTouch, isMatchOn]);
  const leaveRoom = () => void client.disconnect();
  const startOnline = (connect: (player: PlayerProfile) => Promise<void>) => {
    setIsPracticing(false);
    void connect({ name: settings.name, characterId: settings.characterId });
  };

  return (
    <div className={isTouch ? "app-shell touch" : "app-shell"}>
      {/* Another arena needs a fresh engine. */}
      <ArenaViewport
        key={arena}
        arena={arena}
        engineApiRef={engineApiRef}
        settings={settings}
        isTouch={isTouch}
        onPointerLockChange={setIsPointerLocked}
        isHudVisible={
          !isPaused &&
          ((isConnected && !isInLobby) || isPracticing || isWarmingUp)
        }
        stageView={stageView}
        isPracticeRange={isPracticing && !isConnected}
        botLevel={settings.practice.hasBots ? settings.practice.level : null}
        onReady={() => setReadyArena(arena)}
        isReconnecting={snapshot.isReconnecting}
        players={room?.players ?? []}
        remotePlayers={room?.remotePlayers ?? []}
        localPlayer={room?.localPlayer ?? null}
        ownerWeaponState={snapshot.ownerWeaponState}
        localSessionId={snapshot.sessionId}
        isMultiplayerConnected={isConnected && !isWarmingUp}
        matchState={matchState}
        mode={room?.mode}
        teamScores={room?.teamScores}
        serverTick={room?.serverTick ?? null}
        isShowingResults={isShowingResults}
        countdownEndsAtMs={room?.countdownEndsAtMs ?? 0}
        matchEndsAtMs={room?.matchEndsAtMs ?? 0}
        matchResult={matchResult}
        subscribePing={subscribePing}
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

      <div
        className={isArenaReady ? "loading-veil loading-veil-done" : "loading-veil"}
        role="status"
      >
        {!isArenaReady && "Loading the arena"}
      </div>

      {isAtTitle && (
        <TitleScreen
          settings={settings}
          onChange={updateSettings}
          isConnecting={snapshot.status === "connecting"}
          error={snapshot.error}
          invitedTo={invitedTo}
          onQuickPlay={(mode) => {
            fillScreen();
            const arena = ARENA_IDS[Math.floor(Math.random() * ARENA_IDS.length)];
            startOnline((player) => client.joinOrCreate(player, mode, arena));
          }}
          onCreateRoom={() =>
            startOnline((player) => client.createPrivateRoom(player, arena))
          }
          onJoinRoom={(code) => {
            fillScreen();
            startOnline((player) => client.joinByCode(code, player));
          }}
          onPractice={() => {
            setIsPracticing(true);
            enterGame();
          }}
        />
      )}

      {isInLobby && !isPointerLocked && (
        <Lobby
          room={room}
          engineApiRef={engineApiRef}
          onReady={(isReady) => {
            client.sendReadyState(isReady);
          }}
          onModeChange={(mode) => client.sendGameMode(mode)}
          onArenaChange={(next) => client.sendArena(next)}
          onTeamChange={(team) => client.sendTeam(team)}
          onWarmUp={enterGame}
          onLeave={leaveRoom}
        />
      )}

      {isShowingResults && (
        <Results
          room={room}
          matchResult={matchResult}
          engineApiRef={engineApiRef}
          onRematchVote={(vote) => {
            client.sendRematchVote(vote);
          }}
          onLeave={leaveRoom}
        />
      )}

      {isWarmingUp && (
        <p className="warm-up-strip" role="status">
          <strong>Warm-up</strong> {describeWait(room)}
          <span>Esc for the lobby</span>
        </p>
      )}

      {isMatchOn && !isTouch && !isPointerLocked && !hasEnteredMatch && (
        <button type="button" className="take-control" onClick={enterGame}>
          <span>Click to take control</span>
        </button>
      )}

      {isTouch && isPointerLocked && (
        <p className="rotate-hint" role="status">
          <strong>Turn your phone sideways</strong>
          If nothing happens, switch off the rotation lock.
        </p>
      )}

      {isPaused && (
        <PauseMenu
          settings={settings}
          onChange={updateSettings}
          isMatchLive={isMatchOn}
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
