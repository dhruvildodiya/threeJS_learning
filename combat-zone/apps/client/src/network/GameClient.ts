import { Client, type Room } from "@colyseus/sdk";
import { GAME_CONFIG } from "@combat-zone/game-config";
import {
  GAME_ROOM_NAME,
  MOVEMENT_INPUT_MESSAGE,
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  type ConnectionStatus,
  type MovementInput,
  type OwnerWeaponStateSnapshot,
  type PlayerDamagedEvent,
  type PlayerEliminatedEvent,
  type PlayerStateSnapshot,
  type RoomSummary,
  type WeaponFireRequest,
  type WeaponIdContract,
  type WeaponShotEvent,
} from "@combat-zone/shared";

interface SyncedPlayerState {
  sessionId: string;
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
  isGrounded: boolean;
  isAlive: boolean;
  lastProcessedInputSequence: number;
  equippedWeaponId: string;
  isReloading: boolean;
}

interface SyncedRoomState {
  players: {
    size: number;
    forEach: (callback: (player: SyncedPlayerState, key: string) => void) => void;
  };
  maxPlayers: number;
}

export interface GameClientSnapshot {
  status: ConnectionStatus;
  sessionId: string | null;
  room: RoomSummary | null;
  ownerWeaponState: OwnerWeaponStateSnapshot | null;
  error: string | null;
  lastEvent: string | null;
}

type SnapshotListener = (snapshot: GameClientSnapshot) => void;
type ShotEventListener = (event: WeaponShotEvent) => void;
type DamageEventListener = (event: PlayerDamagedEvent) => void;
type EliminationEventListener = (event: PlayerEliminatedEvent) => void;

const DEFAULT_SERVER_URL =
  import.meta.env?.VITE_SERVER_URL ?? "ws://localhost:2567";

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
  private snapshot: GameClientSnapshot = {
    status: "disconnected",
    sessionId: null,
    room: null,
    ownerWeaponState: null,
    error: null,
    lastEvent: null,
  };

  constructor(serverUrl: string = DEFAULT_SERVER_URL) {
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

  getSnapshot(): GameClientSnapshot {
    return this.snapshot;
  }

  async joinOrCreate(): Promise<void> {
    await this.connectWith(() =>
      this.client.joinOrCreate<SyncedRoomState>(GAME_ROOM_NAME)
    );
  }

  async createRoom(): Promise<void> {
    await this.connectWith(() =>
      this.client.create<SyncedRoomState>(GAME_ROOM_NAME)
    );
  }

  async joinById(roomId: string): Promise<void> {
    const trimmed = roomId.trim();
    if (!trimmed) {
      this.updateSnapshot({
        status: "error",
        error: "Please enter a valid Room ID.",
      });
      return;
    }

    await this.connectWith(() =>
      this.client.joinById<SyncedRoomState>(trimmed)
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
      });
      return;
    }

    const activeRoom = this.room;
    this.room = null;
    try {
      await activeRoom.leave();
    } finally {
      this.updateSnapshot({
        status: "disconnected",
        sessionId: null,
        room: null,
        ownerWeaponState: null,
        error: null,
        lastEvent: "Left room",
      });
    }
  }

  dispose(): void {
    void this.disconnect();
    this.listeners.clear();
    this.shotListeners.clear();
    this.damageListeners.clear();
    this.eliminationListeners.clear();
  }

  sendMovementInput(input: MovementInput): boolean {
    if (!this.room || this.snapshot.status !== "connected") {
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
    if (this.snapshot.room?.localPlayer?.isAlive === false) {
      return false;
    }
    this.room.send(WEAPON_FIRE_MESSAGE, request);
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
        const message =
          err instanceof Error ? err.message : "Failed to connect to server.";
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

  private attachRoom(room: Room<SyncedRoomState>): void {
    this.room = room;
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
          isGrounded: player.isGrounded,
          isAlive: player.isAlive,
          lastProcessedInputSequence: player.lastProcessedInputSequence,
          equippedWeaponId: player.equippedWeaponId,
          isReloading: player.isReloading,
        };
        players.push(snapshot);
        currentIds.add(player.sessionId);

        if (player.sessionId === room.sessionId) {
          localPlayer = snapshot;
        } else {
          remotePlayers.push(snapshot);
        }
      });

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

      this.updateSnapshot({
        status: "connected",
        sessionId: room.sessionId,
        room: {
          roomId: room.roomId,
          playerCount: players.length,
          maxPlayers: state.maxPlayers || GAME_CONFIG.maxPlayersPerRoom,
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
        maxPlayers: GAME_CONFIG.maxPlayersPerRoom,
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
    room.send(WEAPON_STATE_SYNC_MESSAGE, {});

    room.onError((code, message) => {
      if (this.room !== room) {
        return;
      }
      this.updateSnapshot({
        status: "error",
        error: `Room error (${code}): ${message ?? "Unknown error"}`,
      });
    });

    room.onLeave((code, reason) => {
      if (this.room !== room) {
        return;
      }
      this.room = null;
      this.knownPlayerIds.clear();
      this.updateSnapshot({
        status: "disconnected",
        sessionId: null,
        room: null,
        ownerWeaponState: null,
        error: `Unexpected disconnection (${code})${reason ? `: ${reason}` : ""}`,
        lastEvent: "Disconnected unexpectedly",
      });
    });
  }

  private updateSnapshot(partial: Partial<GameClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
