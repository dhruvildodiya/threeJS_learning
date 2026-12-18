import { Room, type Client } from "colyseus";
import { ARENA_SPAWN_POINTS, GAME_CONFIG } from "@combat-zone/game-config";
import { MOVEMENT_INPUT_MESSAGE } from "@combat-zone/shared";
import { loadCollisionGeometryFromGlb } from "../physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../physics/ServerMovementController.js";
import {
  SERVER_FIXED_TIMESTEP,
  ServerPhysicsWorld,
} from "../physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../physics/ServerPlayerPhysics.js";
import { GameRoomState, PlayerState } from "./schema/GameRoomState.js";

export const AUTHORITATIVE_REPLICATION_HZ = 25;
export const AUTHORITATIVE_PATCH_INTERVAL_MS =
  1000 / AUTHORITATIVE_REPLICATION_HZ;

export class GameRoom extends Room {
  override maxClients = GAME_CONFIG.maxPlayersPerRoom;
  override patchRate = AUTHORITATIVE_PATCH_INTERVAL_MS;
  override state = new GameRoomState();
  private nextSpawnIndex = 0;
  private physicsWorld: ServerPhysicsWorld | null = null;
  private playerPhysics: ServerPlayerPhysics | null = null;
  private movementController: ServerMovementController | null = null;
  private readonly inputBuffer = new PlayerInputBuffer();
  private isDisposed = false;

  override async onCreate(): Promise<void> {
    this.maxClients = GAME_CONFIG.maxPlayersPerRoom;
    this.state.maxPlayers = GAME_CONFIG.maxPlayersPerRoom;

    const [physicsWorld, collisionData] = await Promise.all([
      ServerPhysicsWorld.create(),
      loadCollisionGeometryFromGlb(),
    ]);

    if (this.isDisposed) {
      physicsWorld.dispose();
      return;
    }

    physicsWorld.setArenaTrimesh(collisionData.vertices, collisionData.indices);
    this.physicsWorld = physicsWorld;
    this.playerPhysics = new ServerPlayerPhysics(physicsWorld);
    this.movementController = new ServerMovementController(
      physicsWorld,
      this.playerPhysics
    );

    this.onMessage(MOVEMENT_INPUT_MESSAGE, (client, payload: unknown) => {
      this.inputBuffer.handleInput(client.sessionId, payload);
    });

    this.setSimulationInterval((deltaTimeMs) => {
      if (this.isDisposed || !this.movementController) {
        return;
      }
      this.movementController.update(
        deltaTimeMs / 1000,
        this.state.players,
        this.inputBuffer
      );
    }, SERVER_FIXED_TIMESTEP * 1000);

    console.log(
      `[GameRoom] Created room ${this.roomId} (maxPlayers=${this.maxClients}, simHz=60, patchHz=${AUTHORITATIVE_REPLICATION_HZ}, colliders=${collisionData.sourceMeshCount} COL_* meshes)`
    );
  }

  override onJoin(client: Client): void {
    const spawn =
      ARENA_SPAWN_POINTS[this.nextSpawnIndex % ARENA_SPAWN_POINTS.length];
    this.nextSpawnIndex++;

    this.playerPhysics?.createPlayer(client.sessionId, spawn);
    this.movementController?.addPlayer(client.sessionId, spawn.yaw, spawn.pitch);

    const player = new PlayerState();
    player.sessionId = client.sessionId;
    player.joinedAt = Date.now();
    player.positionX = spawn.x;
    player.positionY = spawn.y;
    player.positionZ = spawn.z;
    player.velocityX = 0;
    player.velocityY = 0;
    player.velocityZ = 0;
    player.yaw = spawn.yaw;
    player.pitch = spawn.pitch;
    player.health = GAME_CONFIG.startingHealth;
    player.isMoving = false;
    player.isSprinting = false;
    player.isCrouching = false;
    player.isGrounded = false;
    player.isAlive = true;
    player.lastProcessedInputSequence = -1;

    this.state.players.set(client.sessionId, player);

    console.log(
      `[GameRoom] Player joined: ${client.sessionId} at ${spawn.id} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients})`
    );
  }

  override onLeave(client: Client): void {
    this.inputBuffer.removePlayer(client.sessionId);
    this.movementController?.removePlayer(client.sessionId);
    this.playerPhysics?.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);

    console.log(
      `[GameRoom] Player left: ${client.sessionId} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients})`
    );
  }

  override onDispose(): void {
    this.isDisposed = true;
    this.inputBuffer.clear();
    this.movementController?.clear();
    this.movementController = null;
    this.playerPhysics?.dispose();
    this.playerPhysics = null;
    this.physicsWorld?.dispose();
    this.physicsWorld = null;
    console.log(`[GameRoom] Disposed room ${this.roomId}`);
  }
}
