import { Room, type Client } from "colyseus";
import { ARENA_SPAWN_POINTS, GAME_CONFIG } from "@combat-zone/game-config";
import {
  MOVEMENT_INPUT_MESSAGE,
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  type WeaponShotEvent,
} from "@combat-zone/shared";
import { loadCollisionGeometryFromGlb } from "../physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../physics/ServerMovementController.js";
import {
  SERVER_FIXED_TIMESTEP,
  ServerPhysicsWorld,
} from "../physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../physics/ServerPlayerPhysics.js";
import { ServerDamageManager } from "../weapons/ServerDamageManager.js";
import { ServerHitDetection } from "../weapons/ServerHitDetection.js";
import { ServerWeaponStateManager } from "../weapons/ServerWeaponStateManager.js";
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
  private hitDetection: ServerHitDetection | null = null;
  private readonly inputBuffer = new PlayerInputBuffer();
  private readonly weaponStateManager = new ServerWeaponStateManager();
  private readonly damageManager = new ServerDamageManager();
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
    this.hitDetection = new ServerHitDetection(physicsWorld, this.playerPhysics);
    this.movementController = new ServerMovementController(
      physicsWorld,
      this.playerPhysics
    );

    this.onMessage(MOVEMENT_INPUT_MESSAGE, (client, payload: unknown) => {
      this.inputBuffer.handleInput(client.sessionId, payload);
    });

    this.onMessage(WEAPON_STATE_SYNC_MESSAGE, (client) => {
      const ownerSnapshot = this.weaponStateManager.getOwnerSnapshot(
        client.sessionId
      );
      if (ownerSnapshot) {
        client.send(OWNER_WEAPON_STATE_MESSAGE, ownerSnapshot);
      }
    });

    this.onMessage(WEAPON_SWITCH_MESSAGE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) {
        return;
      }
      const result = this.weaponStateManager.handleSwitchRequest(
        client.sessionId,
        payload,
        player.isAlive
      );
      if (!result.accepted) {
        return;
      }
      if (player.equippedWeaponId !== result.snapshot.equippedWeaponId) {
        player.equippedWeaponId = result.snapshot.equippedWeaponId;
      }
      if (player.isReloading !== result.snapshot.isReloading) {
        player.isReloading = result.snapshot.isReloading;
      }
      client.send(OWNER_WEAPON_STATE_MESSAGE, result.snapshot);
    });

    this.onMessage(WEAPON_RELOAD_MESSAGE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) {
        return;
      }
      const result = this.weaponStateManager.handleReloadRequest(
        client.sessionId,
        payload,
        player.isAlive
      );
      if (!result.accepted) {
        return;
      }
      if (player.isReloading !== result.snapshot.isReloading) {
        player.isReloading = result.snapshot.isReloading;
      }
      client.send(OWNER_WEAPON_STATE_MESSAGE, result.snapshot);
    });

    this.onMessage(WEAPON_FIRE_MESSAGE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) {
        return;
      }
      const result = this.weaponStateManager.handleFireRequest(
        client.sessionId,
        payload,
        player
      );
      if (!result.accepted) {
        return;
      }
      const hits = this.hitDetection
        ? this.hitDetection.resolveShot(result.shotEvent, this.state.players)
        : [];
      const damageResult = this.damageManager.processShotHits(
        hits,
        this.state.players
      );
      const shotEvent: WeaponShotEvent = {
        ...result.shotEvent,
        hits,
      };
      client.send(OWNER_WEAPON_STATE_MESSAGE, result.ownerSnapshot);
      this.broadcast(WEAPON_SHOT_EVENT_MESSAGE, shotEvent, {
        except: client,
      });

      for (const damaged of damageResult.damagedEvents) {
        const targetClient = this.clients.find(
          (c) => c.sessionId === damaged.targetSessionId
        );
        targetClient?.send(PLAYER_DAMAGED_MESSAGE, damaged);
      }

      for (const eliminated of damageResult.eliminatedEvents) {
        this.inputBuffer.removePlayer(eliminated.eliminatedSessionId);
        const reloadCancelled = this.weaponStateManager.cancelReload(
          eliminated.eliminatedSessionId
        );
        if (reloadCancelled) {
          const eliminatedClient = this.clients.find(
            (c) => c.sessionId === eliminated.eliminatedSessionId
          );
          const ownerSnapshot = this.weaponStateManager.getOwnerSnapshot(
            eliminated.eliminatedSessionId
          );
          if (eliminatedClient && ownerSnapshot) {
            eliminatedClient.send(OWNER_WEAPON_STATE_MESSAGE, ownerSnapshot);
          }
        }
        this.broadcast(PLAYER_ELIMINATED_MESSAGE, eliminated);
      }
    });

    this.setSimulationInterval((deltaTimeMs) => {
      if (this.isDisposed || !this.movementController) {
        return;
      }
      const deltaSeconds = deltaTimeMs / 1000;
      this.movementController.update(
        deltaSeconds,
        this.state.players,
        this.inputBuffer
      );
      const updatedWeaponPlayers = this.weaponStateManager.update(
        deltaSeconds,
        this.state.players
      );
      for (const sessionId of updatedWeaponPlayers) {
        const ownerClient = this.clients.find(
          (c) => c.sessionId === sessionId
        );
        const ownerSnapshot =
          this.weaponStateManager.getOwnerSnapshot(sessionId);
        if (ownerClient && ownerSnapshot) {
          ownerClient.send(OWNER_WEAPON_STATE_MESSAGE, ownerSnapshot);
        }
      }
    }, SERVER_FIXED_TIMESTEP * 1000);

    console.log(
      `[GameRoom] Created room ${this.roomId} (maxPlayers=${this.maxClients}, simHz=60, patchHz=${AUTHORITATIVE_REPLICATION_HZ}, colliders=${collisionData.sourceMeshCount} COL_* meshes)`
    );
  }

  override onJoin(client: Client): void {
    const spawn =
      ARENA_SPAWN_POINTS[this.nextSpawnIndex % ARENA_SPAWN_POINTS.length];
    this.nextSpawnIndex++;

    const playerBody = this.playerPhysics?.createPlayer(client.sessionId, spawn);
    if (playerBody) {
      this.hitDetection?.registerPlayer(
        client.sessionId,
        playerBody.collider.handle
      );
    }
    const initialFeet =
      playerBody && this.playerPhysics
        ? this.playerPhysics.getFeetPosition(playerBody)
        : null;
    this.movementController?.addPlayer(client.sessionId, spawn.yaw, spawn.pitch);
    const initialWeaponState = this.weaponStateManager.addPlayer(
      client.sessionId
    );

    const player = new PlayerState();
    player.sessionId = client.sessionId;
    player.joinedAt = Date.now();
    player.positionX = initialFeet ? initialFeet.x : spawn.x;
    player.positionY = initialFeet ? initialFeet.y : spawn.y;
    player.positionZ = initialFeet ? initialFeet.z : spawn.z;
    player.velocityX = 0;
    player.velocityY = 0;
    player.velocityZ = 0;
    player.yaw = spawn.yaw;
    player.pitch = spawn.pitch;
    player.health = GAME_CONFIG.startingHealth;
    player.maxHealth = GAME_CONFIG.startingHealth;
    player.isMoving = false;
    player.isSprinting = false;
    player.isCrouching = false;
    player.isGrounded = false;
    player.isAlive = true;
    player.lastProcessedInputSequence = -1;
    player.equippedWeaponId = initialWeaponState.equippedWeaponId;
    player.isReloading = initialWeaponState.isReloading;

    this.state.players.set(client.sessionId, player);

    console.log(
      `[GameRoom] Player joined: ${client.sessionId} at ${spawn.id} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients})`
    );
  }

  override onLeave(client: Client): void {
    const leavingBody = this.playerPhysics?.getPlayer(client.sessionId);
    if (leavingBody) {
      this.hitDetection?.unregisterPlayer(leavingBody.collider.handle);
    }
    this.inputBuffer.removePlayer(client.sessionId);
    this.weaponStateManager.removePlayer(client.sessionId);
    this.damageManager.removePlayer(client.sessionId);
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
    this.weaponStateManager.clear();
    this.damageManager.clear();
    this.hitDetection?.clear();
    this.hitDetection = null;
    this.movementController?.clear();
    this.movementController = null;
    this.playerPhysics?.dispose();
    this.playerPhysics = null;
    this.physicsWorld?.dispose();
    this.physicsWorld = null;
    console.log(`[GameRoom] Disposed room ${this.roomId}`);
  }
}
