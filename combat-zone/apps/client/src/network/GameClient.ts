import { Client, type Room } from "@colyseus/sdk";
import { GAME_CONFIG } from "@combat-zone/game-config";
import {
  GAME_ROOM_NAME,
  MOVEMENT_INPUT_MESSAGE,
  type ConnectionStatus,
  type MovementInput,
  type PlayerStateSnapshot,
  type RoomSummary,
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
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  isGrounded: boolean;
  isAlive: boolean;
  lastProcessedInputSequence: number;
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
  error: string | null;
  lastEvent: string | null;
}

type SnapshotListener = (snapshot: GameClientSnapshot) => void;

const DEFAULT_SERVER_URL =
  import.meta.env?.VITE_SERVER_URL ?? "ws://localhost:2567";

export class GameClient {
  private readonly client: Client;
  private room: Room<SyncedRoomState> | null = null;
  private pendingConnection: Promise<void> | null = null;
  private connectionGeneration = 0;
  private knownPlayerIds = new Set<string>();
  private listeners = new Set<SnapshotListener>();
  private snapshot: GameClientSnapshot = {
    status: "disconnected",
    sessionId: null,
    room: null,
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
        error: null,
        lastEvent: "Left room",
      });
    }
  }

  dispose(): void {
    void this.disconnect();
    this.listeners.clear();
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
          isMoving: player.isMoving,
          isSprinting: player.isSprinting,
          isCrouching: player.isCrouching,
          isGrounded: player.isGrounded,
          isAlive: player.isAlive,
          lastProcessedInputSequence: player.lastProcessedInputSequence,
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
