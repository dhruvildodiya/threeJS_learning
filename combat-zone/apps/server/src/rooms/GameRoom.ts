import { Room, type Client } from "colyseus";
import { ARENA_SPAWN_POINTS, GAME_CONFIG } from "@combat-zone/game-config";
import {
  MOVEMENT_INPUT_MESSAGE,
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  PLAYER_READY_MESSAGE,
  PLAYER_RESPAWNED_MESSAGE,
  REMATCH_VOTE_MESSAGE,
  SHOT_HIT_CONFIRMED_MESSAGE,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  type MatchState,
  type PlayerRespawnedEvent,
  type ShotHitConfirmedEvent,
  type WeaponShotEvent,
} from "@combat-zone/shared";
import { MatchManager } from "../match/MatchManager.js";
import { RematchManager } from "../match/RematchManager.js";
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
import { ServerRespawnManager } from "../weapons/ServerRespawnManager.js";
import { ServerScoreManager } from "../weapons/ServerScoreManager.js";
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
  private readonly respawnManager = new ServerRespawnManager();
  private readonly scoreManager = new ServerScoreManager();
  private readonly matchManager = new MatchManager();
  private readonly rematchManager = new RematchManager();
  private isDisposed = false;

  override async onCreate(): Promise<void> {
    this.maxClients = GAME_CONFIG.maxPlayersPerRoom;
    this.state.minPlayers = GAME_CONFIG.minPlayersToStart;
    this.state.maxPlayers = GAME_CONFIG.maxPlayersPerRoom;
    this.state.matchId = this.matchManager.getMatchId();
    this.state.matchState = this.matchManager.getState();
    this.state.canStartMatch = false;
    this.state.countdownEndsAtMs = 0;
    this.state.matchEndsAtMs = 0;
    this.state.serverTimeMs = Date.now();
    this.state.matchEndReason = "";
    this.state.matchOutcome = "";
    this.state.matchResultJson = "";
    this.state.rematchVoteCount = 0;
    this.state.rematchRequiredVotes = 0;
    this.state.canRematch = false;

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
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
      this.inputBuffer.handleInput(client.sessionId, payload);
    });

    this.onMessage(PLAYER_READY_MESSAGE, (client, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) {
        return;
      }
      const result = this.matchManager.setPlayerReady(player, payload);
      if (!result.ok) {
        return;
      }
      this.updateLobbyEligibility();
    });

    this.onMessage(REMATCH_VOTE_MESSAGE, (client, payload: unknown) => {
      const result = this.rematchManager.setVote(
        client.sessionId,
        payload,
        this.matchManager.getState(),
        this.state.players
      );
      if (!result.ok) {
        return;
      }
      if (result.status.approved) {
        this.resetMatchToLobby();
        return;
      }
      this.syncMatchSchema();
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
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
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
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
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
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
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
        targetClient?.send(PLAYER_DAMAGED_MESSAGE, {
          ...damaged,
          sourceX: player.positionX,
          sourceZ: player.positionZ,
        });
      }

      if (damageResult.damagedEvents.length > 0) {
        const confirmEvent: ShotHitConfirmedEvent = {
          weaponId: result.shotEvent.weaponId,
          shotSequence: result.shotEvent.shotSequence,
          hitCount: damageResult.damagedEvents.length,
          eliminated: damageResult.eliminatedEvents.length > 0,
        };
        client.send(SHOT_HIT_CONFIRMED_MESSAGE, confirmEvent);
      }

      for (const eliminated of damageResult.eliminatedEvents) {
        const scored = this.scoreManager.recordElimination(
          eliminated,
          this.state.players
        );
        if (!scored) {
          continue;
        }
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
        this.respawnManager.scheduleRespawn(
          eliminated.eliminatedSessionId,
          GAME_CONFIG.respawnDelaySeconds
        );
        this.broadcast(PLAYER_ELIMINATED_MESSAGE, {
          ...eliminated,
          respawnDelaySeconds: GAME_CONFIG.respawnDelaySeconds,
        });
      }

      if (damageResult.eliminatedEvents.length > 0) {
        const finished = this.matchManager.evaluateScoreLimit(
          this.state.players
        );
        if (finished) {
          this.respawnManager.clear();
          this.inputBuffer.clear();
          this.syncMatchSchema();
        }
      }
    });

    this.setSimulationInterval((deltaTimeMs) => {
      if (this.isDisposed || !this.movementController) {
        return;
      }
      const deltaSeconds = deltaTimeMs / 1000;
      if (this.matchManager.updateCountdown(deltaSeconds)) {
        this.syncMatchSchema();
      }
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
      if (this.matchManager.updateMatchTimer(deltaSeconds, this.state.players)) {
        this.respawnManager.clear();
        this.inputBuffer.clear();
        this.syncMatchSchema();
        return;
      }
      const readyToRespawn = this.respawnManager.update(deltaSeconds);
      for (const sessionId of readyToRespawn) {
        this.respawnPlayer(sessionId);
      }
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
    player.isReady = false;
    player.rematchVote = false;
    this.scoreManager.initializePlayer(player);

    this.state.players.set(client.sessionId, player);
    this.state.serverTimeMs = Date.now();
    this.updateLobbyEligibility();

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
    this.rematchManager.removePlayer(client.sessionId);
    this.respawnManager.cancelRespawn(client.sessionId);
    this.weaponStateManager.removePlayer(client.sessionId);
    this.damageManager.removePlayer(client.sessionId);
    this.scoreManager.removePlayer(client.sessionId);
    this.movementController?.removePlayer(client.sessionId);
    this.playerPhysics?.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.matchManager.getState() === "FINISHED") {
      const rematchStatus = this.rematchManager.getStatus(
        this.matchManager.getState(),
        this.state.players
      );
      if (rematchStatus.approved) {
        this.resetMatchToLobby();
      } else {
        this.syncMatchSchema();
      }
    } else {
      this.updateLobbyEligibility();
    }

    console.log(
      `[GameRoom] Player left: ${client.sessionId} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients})`
    );
  }

  override onDispose(): void {
    this.isDisposed = true;
    this.inputBuffer.clear();
    this.rematchManager.clear();
    this.respawnManager.clear();
    this.weaponStateManager.clear();
    this.damageManager.clear();
    this.scoreManager.clear();
    this.matchManager.reset();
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

  private respawnPlayer(sessionId: string): void {
    const player = this.state.players.get(sessionId);
    if (!player || player.isAlive) {
      return;
    }

    const spawn = this.respawnManager.selectSpawnPoint(
      this.state.players,
      sessionId
    );
    const feet = this.playerPhysics?.respawnPlayer(sessionId, spawn) ?? {
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
    };

    this.inputBuffer.removePlayer(sessionId);
    this.movementController?.resetPlayer(sessionId, spawn.yaw, spawn.pitch);
    const restoredWeapons = this.weaponStateManager.resetPlayer(sessionId);
    this.damageManager.resetPlayer(sessionId);
    this.scoreManager.markRespawned(sessionId);

    player.positionX = feet.x;
    player.positionY = feet.y;
    player.positionZ = feet.z;
    player.velocityX = 0;
    player.velocityY = 0;
    player.velocityZ = 0;
    player.yaw = spawn.yaw;
    player.pitch = spawn.pitch;
    player.health = player.maxHealth;
    player.isMoving = false;
    player.isSprinting = false;
    player.isCrouching = false;
    player.isGrounded = false;
    player.isAlive = true;
    player.lastProcessedInputSequence = -1;
    if (restoredWeapons) {
      player.equippedWeaponId = restoredWeapons.equippedWeaponId;
      player.isReloading = restoredWeapons.isReloading;
    }

    const ownerClient = this.clients.find((c) => c.sessionId === sessionId);
    if (ownerClient && restoredWeapons) {
      ownerClient.send(OWNER_WEAPON_STATE_MESSAGE, restoredWeapons);
    }

    const respawnEvent: PlayerRespawnedEvent = {
      sessionId,
      positionX: feet.x,
      positionY: feet.y,
      positionZ: feet.z,
      yaw: spawn.yaw,
      pitch: spawn.pitch,
    };
    this.broadcast(PLAYER_RESPAWNED_MESSAGE, respawnEvent);
  }

  protected resetMatchToLobby(): boolean {
    if (this.matchManager.getState() !== "FINISHED") {
      return false;
    }
    if (!this.rematchManager.beginReset()) {
      return false;
    }

    try {
      const result = this.matchManager.transitionTo("WAITING");
      if (!result.ok) {
        return false;
      }

      this.rematchManager.clear();
      this.respawnManager.clear();
      this.inputBuffer.clear();
      this.damageManager.clear();
      this.scoreManager.clear();
      this.matchManager.resetAllReadiness(this.state.players);
      this.nextSpawnIndex = 0;

      for (const [sessionId, player] of this.state.players.entries()) {
        const spawn =
          ARENA_SPAWN_POINTS[this.nextSpawnIndex % ARENA_SPAWN_POINTS.length];
        this.nextSpawnIndex++;

        const feet = this.playerPhysics?.respawnPlayer(sessionId, spawn) ?? {
          x: spawn.x,
          y: spawn.y,
          z: spawn.z,
        };
        this.movementController?.resetPlayer(sessionId, spawn.yaw, spawn.pitch);
        const restoredWeapons = this.weaponStateManager.resetPlayer(sessionId);
        this.scoreManager.initializePlayer(player);

        player.positionX = feet.x;
        player.positionY = feet.y;
        player.positionZ = feet.z;
        player.velocityX = 0;
        player.velocityY = 0;
        player.velocityZ = 0;
        player.yaw = spawn.yaw;
        player.pitch = spawn.pitch;
        player.health = player.maxHealth;
        player.isMoving = false;
        player.isSprinting = false;
        player.isCrouching = false;
        player.isGrounded = false;
        player.isAlive = true;
        player.lastProcessedInputSequence = -1;
        player.isReady = false;
        player.rematchVote = false;
        if (restoredWeapons) {
          player.equippedWeaponId = restoredWeapons.equippedWeaponId;
          player.isReloading = restoredWeapons.isReloading;
        }

        const ownerClient = this.clients.find((c) => c.sessionId === sessionId);
        if (ownerClient && restoredWeapons) {
          ownerClient.send(OWNER_WEAPON_STATE_MESSAGE, restoredWeapons);
        }
      }

      this.syncMatchSchema();
      return true;
    } finally {
      this.rematchManager.finishReset();
    }
  }

  protected transitionMatchState(nextState: MatchState): boolean {
    if (this.matchManager.getState() === "FINISHED" && nextState === "WAITING") {
      return this.resetMatchToLobby();
    }
    const result = this.matchManager.transitionTo(nextState);
    if (!result.ok) {
      return false;
    }
    this.state.matchState = result.state;
    this.updateLobbyEligibility();
    return true;
  }

  private updateLobbyEligibility(): void {
    if (this.matchManager.getState() === "COUNTDOWN") {
      let stillEligible = this.state.players.size >= GAME_CONFIG.minPlayersToStart;
      if (stillEligible) {
        for (const player of this.state.players.values()) {
          if (!player.isReady) {
            stillEligible = false;
            break;
          }
        }
      }
      if (!stillEligible) {
        this.matchManager.cancelCountdown();
      }
    }

    if (this.matchManager.getState() === "WAITING") {
      if (this.matchManager.evaluateStartEligibility(this.state.players)) {
        this.matchManager.startCountdown(this.state.players);
      }
    }

    this.syncMatchSchema();
  }

  private syncMatchSchema(): void {
    const matchId = this.matchManager.getMatchId();
    const matchState = this.matchManager.getState();
    const countdownEndsAtMs = this.matchManager.getCountdownEndsAtMs();
    const matchEndsAtMs = this.matchManager.getMatchEndsAtMs();
    const finalResult = this.matchManager.getFinalResult();
    const matchEndReason = finalResult ? finalResult.endReason : "";
    const matchOutcome = finalResult ? finalResult.outcome : "";
    const matchResultJson = finalResult ? JSON.stringify(finalResult) : "";
    const canStart = this.matchManager.evaluateStartEligibility(
      this.state.players
    );
    const rematchStatus = this.rematchManager.getStatus(
      matchState,
      this.state.players
    );

    let changed = this.rematchManager.syncPlayerVotes(this.state.players);
    if (this.state.matchId !== matchId) {
      this.state.matchId = matchId;
      changed = true;
    }
    if (this.state.matchState !== matchState) {
      this.state.matchState = matchState;
      changed = true;
    }
    if (this.state.countdownEndsAtMs !== countdownEndsAtMs) {
      this.state.countdownEndsAtMs = countdownEndsAtMs;
      changed = true;
    }
    if (this.state.matchEndsAtMs !== matchEndsAtMs) {
      this.state.matchEndsAtMs = matchEndsAtMs;
      changed = true;
    }
    if (this.state.matchEndReason !== matchEndReason) {
      this.state.matchEndReason = matchEndReason;
      changed = true;
    }
    if (this.state.matchOutcome !== matchOutcome) {
      this.state.matchOutcome = matchOutcome;
      changed = true;
    }
    if (this.state.matchResultJson !== matchResultJson) {
      this.state.matchResultJson = matchResultJson;
      changed = true;
    }
    if (this.state.canStartMatch !== canStart) {
      this.state.canStartMatch = canStart;
      changed = true;
    }
    if (this.state.rematchVoteCount !== rematchStatus.voteCount) {
      this.state.rematchVoteCount = rematchStatus.voteCount;
      changed = true;
    }
    if (this.state.rematchRequiredVotes !== rematchStatus.requiredVotes) {
      this.state.rematchRequiredVotes = rematchStatus.requiredVotes;
      changed = true;
    }
    if (this.state.canRematch !== rematchStatus.canRematch) {
      this.state.canRematch = rematchStatus.canRematch;
      changed = true;
    }
    if (changed) {
      this.state.serverTimeMs = Date.now();
    }
  }
}
