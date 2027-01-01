import { Client, CloseCode, type Room } from "@colyseus/sdk";
import {
  DEFAULT_ARENA_ID,
  GAME_CONFIG,
  type ArenaId,
} from "@combat-zone/game-config";
import {
  ARENA_MESSAGE,
  ArenaIdSchema,
  GAME_MODE_MESSAGE,
  GAME_ROOM_NAME,
  GameModeSchema,
  MOVEMENT_INPUT_MESSAGE,
  MatchResultSchema,
  MatchStateSchema,
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  PLAYER_READY_MESSAGE,
  PLAYER_RESPAWNED_MESSAGE,
  REMATCH_VOTE_MESSAGE,
  SERVER_ID_PATH,
  SHOT_HIT_CONFIRMED_MESSAGE,
  TEAM_MESSAGE,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  parseRoomCode,
  type ConnectionStatus,
  type GameMode,
  type MovementInput,
  type OwnerWeaponStateSnapshot,
  type PlayerDamagedEvent,
  type PlayerEliminatedEvent,
  type PlayerRespawnedEvent,
  type PlayerStateSnapshot,
  type RoomSummary,
  type ShotHitConfirmedEvent,
  type Team,
  type WeaponFireRequest,
  type WeaponIdContract,
  type WeaponShotEvent,
} from "@combat-zone/shared";
import { observeServerTime } from "../players/serverClock";

interface SyncedPlayerState {
  sessionId: string;
  name: string;
  characterId: number;
  isSpawnProtected: boolean;
  joinedAt: number;
  positionX: number;
  positionY: number;
  positionZ: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  peek: number;
  isGrounded: boolean;
  isAlive: boolean;
  lastProcessedInputSequence: number;
  equippedWeaponId: string;
  isReloading: boolean;
  kills: number;
  deaths: number;
  score: number;
  isReady: boolean;
  rematchVote: boolean;
  isConnected: boolean;
  team: number;
}

interface SyncedRoomState {
  serverId: string;
  players: {
    size: number;
    forEach: (callback: (player: SyncedPlayerState, key: string) => void) => void;
  };
  minPlayers: number;
  maxPlayers: number;
  matchId: number;
  matchState: string;
  canStartMatch: boolean;
  countdownEndsAtMs: number;
  matchEndsAtMs: number;
  serverTimeMs: number;
  serverTick: number;
  lobbyReturnAtMs: number;
  matchEndReason: string;
  matchOutcome: string;
  matchResultJson: string;
  rematchVoteCount: number;
  rematchRequiredVotes: number;
  canRematch: boolean;
  mode: string;
  arena: string;
  isPrivate: boolean;
  hostId: string;
  teamOneScore: number;
  teamTwoScore: number;
}

export interface GameClientSnapshot {
  status: ConnectionStatus;
  sessionId: string | null;
  room: RoomSummary | null;
  ownerWeaponState: OwnerWeaponStateSnapshot | null;
  error: string | null;
  lastEvent: string | null;
  isReconnecting: boolean;
}

type SnapshotListener = (snapshot: GameClientSnapshot) => void;
type ShotEventListener = (event: WeaponShotEvent) => void;
type DamageEventListener = (event: PlayerDamagedEvent) => void;
type EliminationEventListener = (event: PlayerEliminatedEvent) => void;
type RespawnEventListener = (event: PlayerRespawnedEvent) => void;
type HitConfirmEventListener = (event: ShotHitConfirmedEvent) => void;
/** Milliseconds to the server and back; null while unknown. */
type PingListener = (ping: number | null) => void;

/** Sent when joining; the server has the final say on both. */
export interface PlayerProfile {
  readonly name: string;
  readonly characterId: number;
}

/**
 * In production the game server also serves the page. In development it runs
 * next to Vite, on the same machine so invites work across a local network.
 */
const DEFAULT_SERVER_URL =
  import.meta.env?.VITE_SERVER_URL ??
  (import.meta.env?.PROD
    ? globalThis.location.origin
    : `ws://${globalThis.location?.hostname || "localhost"}:2567`);

const SILENCE_CHECK_MS = 1500;
const SILENCE_LIMIT_MS = 6000;

const UNREACHABLE = "Can't reach the game server. Try again in a moment.";
const SERVER_RESTARTED =
  "The game server restarted, so that room is gone. Start a new one to keep playing.";
const AWAY_TOO_LONG =
  "You were disconnected for too long and lost your place. You can join again.";

function describeConnectionError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/not found/i.test(message)) {
    return "That room is closed. Check the code or ask for a new link.";
  }
  if (/locked|full/i.test(message)) {
    return "That room is full.";
  }
  console.warn("[GameClient] Connection failed:", error);
  return UNREACHABLE;
}

export class GameClient {
  private readonly client: Client;
  private room: Room<SyncedRoomState> | null = null;
  private pendingConnection: Promise<void> | null = null;
  private connectionGeneration = 0;
  private knownPlayerIds = new Set<string>();
  private listeners = new Set<SnapshotListener>();
  private shotListeners = new Set<ShotEventListener>();
  private damageListeners = new Set<DamageEventListener>();
  private eliminationListeners = new Set<EliminationEventListener>();
  private respawnListeners = new Set<RespawnEventListener>();
  private hitConfirmListeners = new Set<HitConfirmEventListener>();
  private pingListeners = new Set<PingListener>();
  private ping: number | null = null;
  private snapshot: GameClientSnapshot = {
    status: "disconnected",
    sessionId: null,
    room: null,
    ownerWeaponState: null,
    error: null,
    lastEvent: null,
    isReconnecting: false,
  };

  constructor(private readonly serverUrl: string = DEFAULT_SERVER_URL) {
    this.client = new Client(serverUrl);
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeShotEvents(listener: ShotEventListener): () => void {
    this.shotListeners.add(listener);
    return () => {
      this.shotListeners.delete(listener);
    };
  }

  subscribeDamageEvents(listener: DamageEventListener): () => void {
    this.damageListeners.add(listener);
    return () => {
      this.damageListeners.delete(listener);
    };
  }

  subscribeEliminationEvents(listener: EliminationEventListener): () => void {
    this.eliminationListeners.add(listener);
    return () => {
      this.eliminationListeners.delete(listener);
    };
  }

  subscribeRespawnEvents(listener: RespawnEventListener): () => void {
    this.respawnListeners.add(listener);
    return () => {
      this.respawnListeners.delete(listener);
    };
  }

  subscribeHitConfirmEvents(listener: HitConfirmEventListener): () => void {
    this.hitConfirmListeners.add(listener);
    return () => {
      this.hitConfirmListeners.delete(listener);
    };
  }

  subscribePing(listener: PingListener): () => void {
    this.pingListeners.add(listener);
    listener(this.ping);
    return () => {
      this.pingListeners.delete(listener);
    };
  }

  private setPing(ping: number | null): void {
    if (ping !== this.ping) {
      this.ping = ping;
      this.pingListeners.forEach((listener) => listener(ping));
    }
  }

  getSnapshot(): GameClientSnapshot {
    return this.snapshot;
  }

  /** The arena only counts if no room is open yet. */
  async joinOrCreate(
    player: PlayerProfile,
    mode: GameMode = "ffa",
    arena: ArenaId = DEFAULT_ARENA_ID
  ): Promise<void> {
    await this.connectWith(() =>
      this.client.joinOrCreate<SyncedRoomState>(GAME_ROOM_NAME, {
        ...player,
        mode,
        arena,
      })
    );
  }

  /** A room for friends: quick play never puts strangers in it. */
  async createPrivateRoom(
    player: PlayerProfile,
    arena: ArenaId = DEFAULT_ARENA_ID
  ): Promise<void> {
    await this.connectWith(() =>
      this.client.create<SyncedRoomState>(GAME_ROOM_NAME, {
        ...player,
        isPrivate: true,
        arena,
      })
    );
  }

  async joinByCode(input: string, player: PlayerProfile): Promise<void> {
    const code = parseRoomCode(input);
    if (!code) {
      this.updateSnapshot({
        status: "error",
        error: "Enter the room code your friend sent you.",
      });
      return;
    }

    await this.connectWith(() =>
      this.client.joinById<SyncedRoomState>(code, player)
    );
  }

  async disconnect(): Promise<void> {
    this.connectionGeneration++;
    this.pendingConnection = null;
    this.knownPlayerIds.clear();

    if (!this.room) {
      this.updateSnapshot({
        status: "disconnected",
        sessionId: null,
        room: null,
        ownerWeaponState: null,
        error: null,
        lastEvent: null,
        isReconnecting: false,
      });
      return;
    }

    // Hosts can take 20 seconds to pass on the server's goodbye, so the player
    // is out as soon as they say so.
    const goodbye = this.room.leave();
    this.room = null;
    this.updateSnapshot({
      status: "disconnected",
      sessionId: null,
      room: null,
      ownerWeaponState: null,
      error: null,
      lastEvent: "Left room",
      isReconnecting: false,
    });
    await goodbye;
  }

  dispose(): void {
    void this.disconnect();
    this.listeners.clear();
    this.shotListeners.clear();
    this.damageListeners.clear();
    this.eliminationListeners.clear();
    this.respawnListeners.clear();
    this.hitConfirmListeners.clear();
  }

  sendMovementInput(input: MovementInput): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "IN_PROGRESS") {
      return false;
    }
    if (this.snapshot.room?.localPlayer?.isAlive === false) {
      return false;
    }
    this.room.send(MOVEMENT_INPUT_MESSAGE, input);
    return true;
  }

  sendWeaponSwitch(weaponId: WeaponIdContract): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "IN_PROGRESS") {
      return false;
    }
    if (this.snapshot.room?.localPlayer?.isAlive === false) {
      return false;
    }
    this.room.send(WEAPON_SWITCH_MESSAGE, { weaponId });
    return true;
  }

  sendWeaponReload(): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "IN_PROGRESS") {
      return false;
    }
    if (this.snapshot.room?.localPlayer?.isAlive === false) {
      return false;
    }
    this.room.send(WEAPON_RELOAD_MESSAGE, {});
    return true;
  }

  sendWeaponFire(request: WeaponFireRequest): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "IN_PROGRESS") {
      return false;
    }
    if (this.snapshot.room?.localPlayer?.isAlive === false) {
      return false;
    }
    this.room.send(WEAPON_FIRE_MESSAGE, request);
    return true;
  }

  sendReadyState(isReady: boolean): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "WAITING") {
      return false;
    }
    this.room.send(PLAYER_READY_MESSAGE, { isReady });
    return true;
  }

  /** Only the host of a friends' room is listened to. */
  sendGameMode(mode: GameMode): void {
    if (this.snapshot.room?.matchState === "WAITING") {
      this.room?.send(GAME_MODE_MESSAGE, { mode });
    }
  }

  /** Only the host of a friends' room is listened to. */
  sendArena(arena: ArenaId): void {
    if (this.snapshot.room?.matchState === "WAITING") {
      this.room?.send(ARENA_MESSAGE, { arena });
    }
  }

  sendTeam(team: Team): void {
    if (this.snapshot.room?.matchState === "WAITING") {
      this.room?.send(TEAM_MESSAGE, { team });
    }
  }

  sendRematchVote(vote: boolean): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
      return false;
    }
    if (this.snapshot.room?.matchState !== "FINISHED") {
      return false;
    }
    this.room.send(REMATCH_VOTE_MESSAGE, { vote });
    return true;
  }

  private async connectWith(
    connector: () => Promise<Room<SyncedRoomState>>
  ): Promise<void> {
    // Prevent duplicate connection attempts and duplicate room joins
    if (this.pendingConnection) {
      return this.pendingConnection;
    }
    if (this.room) {
      return;
    }

    const generation = ++this.connectionGeneration;

    this.updateSnapshot({
      status: "connecting",
      sessionId: null,
      room: null,
      error: null,
      lastEvent: null,
    });

    const attempt = (async () => {
      try {
        const room = await connector();
        if (generation !== this.connectionGeneration) {
          await room.leave();
          return;
        }
        this.attachRoom(room);
      } catch (err) {
        if (generation !== this.connectionGeneration) {
          return;
        }
        const message = describeConnectionError(err);
        this.updateSnapshot({
          status: "error",
          sessionId: null,
          room: null,
          error: message,
          lastEvent: null,
        });
      } finally {
        if (generation === this.connectionGeneration) {
          this.pendingConnection = null;
        }
      }
    })();

    this.pendingConnection = attempt;
    return attempt;
  }

  /** The page is closing: free the place at once instead of holding it. */
  leaveBeforeUnload(): void {
    // Mid-match it stays held, as for any other lost connection.
    if (this.snapshot.room?.matchState !== "IN_PROGRESS") {
      void this.disconnect();
    }
  }

  /**
   * Some hosts keep a connection open long after the server behind it is gone,
   * which looks like a frozen game. Without an answer it counts as lost.
   * The same questions measure the ping.
   */
  private watchForSilence(room: Room<SyncedRoomState>): void {
    let lastHeard = performance.now();
    let lastCheck = lastHeard;
    let askedAt: number | null = null;
    this.setPing(null);
    const heard = () => {
      lastHeard = performance.now();
    };
    const ask = () => {
      askedAt = performance.now();
      room.ping((ping) => {
        askedAt = null;
        heard();
        if (this.room === room) {
          this.setPing(ping);
        }
      });
    };
    room.onStateChange(heard);
    // An answer on its way during a drop never arrives.
    room.onDrop(() => {
      askedAt = null;
      if (this.room === room) {
        this.setPing(null);
      }
    });
    ask();
    const timer = setInterval(() => {
      if (this.room !== room) {
        clearInterval(timer);
        return;
      }
      const now = performance.now();
      // A phone or tab that was asleep has not listened, so start over.
      const wasAsleep = now - lastCheck > SILENCE_CHECK_MS * 3;
      lastCheck = now;
      if (wasAsleep || this.snapshot.isReconnecting) {
        lastHeard = now;
        askedAt = null;
      }
      if (now - lastHeard > SILENCE_LIMIT_MS) {
        room.connection.close(CloseCode.MAY_TRY_RECONNECT);
      } else if (askedAt === null) {
        if (!this.snapshot.isReconnecting) {
          ask();
        }
      } else {
        // Still waiting, so it is at least this slow.
        this.setPing(Math.round(now - askedAt));
      }
    }, SILENCE_CHECK_MS);
  }

  /** The server no longer knows this player: say why instead of retrying. */
  private async giveUpRoom(
    room: Room<SyncedRoomState>,
    serverId: string
  ): Promise<void> {
    const generation = this.connectionGeneration;
    this.room = null;
    this.knownPlayerIds.clear();
    void room.leave();

    const currentServerId = await this.fetchServerId();
    if (generation !== this.connectionGeneration) {
      return;
    }
    this.showRoomLost(
      currentServerId === null
        ? UNREACHABLE
        : currentServerId === serverId
          ? AWAY_TOO_LONG
          : SERVER_RESTARTED
    );
  }

  private async fetchServerId(): Promise<string | null> {
    try {
      const response = await fetch(
        new URL(SERVER_ID_PATH, this.serverUrl.replace(/^ws/, "http")),
        { signal: AbortSignal.timeout(5000) }
      );
      return response.ok ? await response.text() : null;
    } catch {
      return null;
    }
  }

  private showRoomLost(error: string): void {
    this.updateSnapshot({
      status: "disconnected",
      sessionId: null,
      room: null,
      ownerWeaponState: null,
      error,
      lastEvent: "Disconnected unexpectedly",
      isReconnecting: false,
    });
  }

  private attachRoom(room: Room<SyncedRoomState>): void {
    this.room = room;
    let serverId = "";
    // By default a drop in the first seconds is final, which is just when
    // people on phones switch apps to send the invite.
    room.reconnection.minUptime = 0;
    this.watchForSilence(room);
    this.knownPlayerIds.clear();

    const syncState = (state: SyncedRoomState) => {
      if (this.room !== room) {
        return;
      }

      const players: PlayerStateSnapshot[] = [];
      const remotePlayers: PlayerStateSnapshot[] = [];
      let localPlayer: PlayerStateSnapshot | null = null;
      const currentIds = new Set<string>();

      state.players.forEach((player) => {
        const snapshot: PlayerStateSnapshot = {
          sessionId: player.sessionId,
          name: player.name,
          characterId: player.characterId,
          isSpawnProtected: player.isSpawnProtected,
          joinedAt: player.joinedAt,
          positionX: player.positionX,
          positionY: player.positionY,
          positionZ: player.positionZ,
          velocityX: player.velocityX,
          velocityY: player.velocityY,
          velocityZ: player.velocityZ,
          yaw: player.yaw,
          pitch: player.pitch,
          health: player.health,
          maxHealth: player.maxHealth || GAME_CONFIG.startingHealth,
          isMoving: player.isMoving,
          isSprinting: player.isSprinting,
          isCrouching: player.isCrouching,
          peek: player.peek,
          isGrounded: player.isGrounded,
          isAlive: player.isAlive,
          lastProcessedInputSequence: player.lastProcessedInputSequence,
          equippedWeaponId: player.equippedWeaponId,
          isReloading: player.isReloading,
          kills: player.kills ?? 0,
          deaths: player.deaths ?? 0,
          score: player.score ?? 0,
          isReady: player.isReady ?? false,
          rematchVote: player.rematchVote ?? false,
          isConnected: player.isConnected ?? true,
          team: player.team ?? 0,
        };
        players.push(snapshot);
        currentIds.add(player.sessionId);

        if (player.sessionId === room.sessionId) {
          localPlayer = snapshot;
        } else {
          remotePlayers.push(snapshot);
        }
      });

      serverId = state.serverId;
      observeServerTime(state.serverTimeMs);

      let lastEvent = this.snapshot.lastEvent;
      for (const id of currentIds) {
        if (!this.knownPlayerIds.has(id)) {
          lastEvent = `Player joined: ${id}`;
        }
      }
      for (const id of this.knownPlayerIds) {
        if (!currentIds.has(id)) {
          lastEvent = `Player left: ${id}`;
        }
      }
      this.knownPlayerIds = currentIds;

      const parsedMatchState = MatchStateSchema.safeParse(state.matchState);
      const matchState = parsedMatchState.success
        ? parsedMatchState.data
        : "WAITING";

      let matchResult = null;
      if (state.matchResultJson) {
        try {
          const parsedJson: unknown = JSON.parse(state.matchResultJson);
          const validated = MatchResultSchema.safeParse(parsedJson);
          if (validated.success) {
            matchResult = validated.data;
          }
        } catch {
          matchResult = null;
        }
      }

      this.updateSnapshot({
        status: "connected",
        sessionId: room.sessionId,
        room: {
          roomId: room.roomId,
          playerCount: players.length,
          minPlayers: state.minPlayers || GAME_CONFIG.minPlayersToStart,
          maxPlayers: state.maxPlayers || GAME_CONFIG.maxPlayersPerRoom,
          matchId: state.matchId ?? 0,
          matchState,
          canStartMatch: Boolean(state.canStartMatch),
          countdownEndsAtMs: state.countdownEndsAtMs ?? 0,
          matchEndsAtMs: state.matchEndsAtMs ?? 0,
          serverTimeMs: state.serverTimeMs ?? 0,
          serverTick: state.serverTick ?? 0,
          lobbyReturnAtMs: state.lobbyReturnAtMs ?? 0,
          matchResult,
          rematchVoteCount: state.rematchVoteCount ?? 0,
          rematchRequiredVotes: state.rematchRequiredVotes ?? players.length,
          canRematch: Boolean(state.canRematch),
          mode: GameModeSchema.catch("ffa").parse(state.mode),
          arena: ArenaIdSchema.catch(DEFAULT_ARENA_ID).parse(state.arena),
          isPrivate: Boolean(state.isPrivate),
          hostId: state.hostId ?? "",
          teamScores: [state.teamOneScore ?? 0, state.teamTwoScore ?? 0],
          localPlayer,
          remotePlayers,
          players,
        },
        error: null,
        lastEvent,
      });
    };

    this.updateSnapshot({
      status: "connected",
      sessionId: room.sessionId,
      room: {
        roomId: room.roomId,
        playerCount: 0,
        minPlayers: GAME_CONFIG.minPlayersToStart,
        maxPlayers: GAME_CONFIG.maxPlayersPerRoom,
        matchId: 0,
        matchState: "WAITING",
        canStartMatch: false,
        countdownEndsAtMs: 0,
        matchEndsAtMs: 0,
        serverTimeMs: 0,
        serverTick: 0,
        lobbyReturnAtMs: 0,
        matchResult: null,
        rematchVoteCount: 0,
        rematchRequiredVotes: 0,
        canRematch: false,
        mode: "ffa",
        arena: null,
        isPrivate: false,
        hostId: "",
        teamScores: [0, 0],
        localPlayer: null,
        remotePlayers: [],
        players: [],
      },
      error: null,
      lastEvent: `Joined room ${room.roomId}`,
    });

    room.onStateChange(syncState);

    room.onMessage(
      OWNER_WEAPON_STATE_MESSAGE,
      (payload: OwnerWeaponStateSnapshot) => {
        if (this.room !== room) {
          return;
        }
        this.updateSnapshot({ ownerWeaponState: payload });
      }
    );
    room.onMessage(WEAPON_SHOT_EVENT_MESSAGE, (event: WeaponShotEvent) => {
      if (this.room !== room) {
        return;
      }
      for (const listener of this.shotListeners) {
        listener(event);
      }
    });
    room.onMessage(PLAYER_DAMAGED_MESSAGE, (event: PlayerDamagedEvent) => {
      if (this.room !== room) {
        return;
      }
      for (const listener of this.damageListeners) {
        listener(event);
      }
    });
    room.onMessage(
      PLAYER_ELIMINATED_MESSAGE,
      (event: PlayerEliminatedEvent) => {
        if (this.room !== room) {
          return;
        }
        for (const listener of this.eliminationListeners) {
          listener(event);
        }
      }
    );
    room.onMessage(PLAYER_RESPAWNED_MESSAGE, (event: PlayerRespawnedEvent) => {
      if (this.room !== room) {
        return;
      }
      for (const listener of this.respawnListeners) {
        listener(event);
      }
    });
    room.onMessage(
      SHOT_HIT_CONFIRMED_MESSAGE,
      (event: ShotHitConfirmedEvent) => {
        if (this.room !== room) {
          return;
        }
        for (const listener of this.hitConfirmListeners) {
          listener(event);
        }
      }
    );
    room.send(WEAPON_STATE_SYNC_MESSAGE, {});

    room.onDrop(() => {
      if (this.room === room) {
        this.updateSnapshot({ isReconnecting: true });
      }
    });

    room.onReconnect(() => {
      if (this.room === room) {
        this.updateSnapshot({ isReconnecting: false });
      }
    });

    room.onError((code, message) => {
      // Without a code it is only the socket: a drop or another retry follows.
      if (this.room !== room || typeof code !== "number") {
        return;
      }
      if (this.snapshot.isReconnecting) {
        void this.giveUpRoom(room, serverId);
        return;
      }
      this.updateSnapshot({
        status: "error",
        error: `Room error (${code}): ${message ?? "Unknown error"}`,
      });
    });

    room.onLeave((code) => {
      if (this.room !== room) {
        return;
      }
      this.room = null;
      this.knownPlayerIds.clear();
      this.showRoomLost(
        code === CloseCode.SERVER_SHUTDOWN
          ? SERVER_RESTARTED
          : code === CloseCode.FAILED_TO_RECONNECT
            ? UNREACHABLE
            : "Lost connection to the match. Try again in a moment."
      );
    });
  }

  private updateSnapshot(partial: Partial<GameClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
