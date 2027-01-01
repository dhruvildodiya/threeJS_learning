import { Room, matchMaker, type Client } from "colyseus";
import {
  ARENAS,
  ARENA_IDS,
  ARENA_SPAWN_POINTS,
  DEFAULT_ARENA_ID,
  COMBAT_CONFIG,
  GAME_CONFIG,
  WEAPONS,
  createShotRng,
  type ArenaId,
  type ArenaSpawnConfig,
} from "@combat-zone/game-config";
import {
  CHARACTER_COUNT,
  GAME_MODE_MESSAGE,
  GameModeRequestSchema,
  ARENA_MESSAGE,
  ArenaIdSchema,
  ArenaRequestSchema,
  GameModeSchema,
  MOVEMENT_INPUT_MESSAGE,
  OWNER_WEAPON_STATE_MESSAGE,
  PLAYER_DAMAGED_MESSAGE,
  PLAYER_ELIMINATED_MESSAGE,
  PLAYER_READY_MESSAGE,
  PLAYER_RESPAWNED_MESSAGE,
  REMATCH_VOTE_MESSAGE,
  SHOT_HIT_CONFIRMED_MESSAGE,
  TEAM_MESSAGE,
  TEAMS,
  TeamRequestSchema,
  WEAPON_FIRE_MESSAGE,
  WEAPON_RELOAD_MESSAGE,
  WEAPON_SHOT_EVENT_MESSAGE,
  WEAPON_STATE_SYNC_MESSAGE,
  WEAPON_SWITCH_MESSAGE,
  countTeam,
  createRoomCode,
  sanitizePlayerName,
  type MatchState,
  type PlayerRespawnedEvent,
  type ShotHitConfirmedEvent,
  type ShotHitResult,
  type WeaponShotEvent,
} from "@combat-zone/shared";
import { MatchManager } from "../match/MatchManager.js";
import { RematchManager } from "../match/RematchManager.js";
import { PlayerInputBuffer } from "../physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../physics/ServerMovementController.js";
import {
  SERVER_FIXED_TIMESTEP,
  ServerPhysicsWorld,
} from "../physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../physics/ServerPlayerPhysics.js";
import { ServerDamageManager } from "../weapons/ServerDamageManager.js";
import { ServerHitDetection } from "../weapons/ServerHitDetection.js";
import { ServerLagCompensator } from "../weapons/ServerLagCompensator.js";
import { ServerRespawnManager } from "../weapons/ServerRespawnManager.js";
import { ServerScoreManager } from "../weapons/ServerScoreManager.js";
import { ServerVitals } from "../weapons/ServerVitals.js";
import { ServerWeaponStateManager } from "../weapons/ServerWeaponStateManager.js";
import { GameRoomState, PlayerState } from "./schema/GameRoomState.js";

export const AUTHORITATIVE_REPLICATION_HZ = 25;
export const AUTHORITATIVE_PATCH_INTERVAL_MS =
  1000 / AUTHORITATIVE_REPLICATION_HZ;

/** After the last kill, once the results cover the screen. */
const NEXT_ARENA_DELAY_SECONDS = 2;

export class GameRoom extends Room {
  override maxClients = GAME_CONFIG.maxPlayersPerRoom;
  override patchRate = AUTHORITATIVE_PATCH_INTERVAL_MS;
  override state = new GameRoomState();
  private lobbyReturnRemaining = 0;
  private nextArenaRemaining = Infinity;
  private currentArena: ArenaId = DEFAULT_ARENA_ID;
  /** The latest one asked for, which may still be loading. */
  private wantedArena: ArenaId = DEFAULT_ARENA_ID;
  private physicsWorld: ServerPhysicsWorld | null = null;
  private playerPhysics: ServerPlayerPhysics | null = null;
  private movementController: ServerMovementController | null = null;
  private hitDetection: ServerHitDetection | null = null;
  private readonly inputBuffer = new PlayerInputBuffer();
  private readonly weaponStateManager = new ServerWeaponStateManager();
  private readonly damageManager = new ServerDamageManager();
  private readonly respawnManager = new ServerRespawnManager();
  private spawns = ARENA_SPAWN_POINTS;
  private readonly lagCompensator = new ServerLagCompensator();
  private readonly vitals = new ServerVitals();
  private readonly scoreManager = new ServerScoreManager();
  private readonly matchManager = new MatchManager();
  private readonly rematchManager = new RematchManager(() =>
    this.matchManager.getMinPlayers()
  );
  private isDisposed = false;

  override async onCreate(options?: {
    isPrivate?: unknown;
    mode?: unknown;
    arena?: unknown;
  }): Promise<void> {
    do {
      this.roomId = createRoomCode();
    } while (matchMaker.getLocalRoomById(this.roomId));
    if (options?.isPrivate === true) {
      // Friends join by code or link; quick play must not fill the room.
      this.state.isPrivate = true;
      await this.setPrivate(true);
    }
    const mode = GameModeSchema.safeParse(options?.mode);
    if (mode.success) {
      this.matchManager.setMode(mode.data);
    }
    this.maxClients = GAME_CONFIG.maxPlayersPerRoom;
    this.state.mode = this.matchManager.getMode();
    this.state.minPlayers = this.matchManager.getMinPlayers();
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

    const arena = ArenaIdSchema.catch(DEFAULT_ARENA_ID).parse(options?.arena);
    this.wantedArena = arena;
    const physicsWorld = await ServerPhysicsWorld.createArena(arena);

    if (this.isDisposed) {
      physicsWorld.dispose();
      return;
    }

    this.enterArena(arena, physicsWorld);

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

    this.onMessage(GAME_MODE_MESSAGE, (client, payload: unknown) => {
      const request = GameModeRequestSchema.safeParse(payload);
      const host = this.state.players.get(client.sessionId);
      if (
        !request.success ||
        !host ||
        !this.state.isPrivate ||
        client.sessionId !== this.state.hostId ||
        !this.matchManager.setMode(request.data.mode)
      ) {
        return;
      }
      for (const player of this.state.players.values()) {
        player.team = 0;
      }
      for (const player of this.state.players.values()) {
        player.team = this.pickTeam();
      }
      // Gives the host a moment to look before everyone else's ready counts.
      host.isReady = false;
      this.updateLobbyEligibility();
    });

    this.onMessage(ARENA_MESSAGE, (client, payload: unknown) => {
      const request = ArenaRequestSchema.safeParse(payload);
      if (
        request.success &&
        this.state.isPrivate &&
        client.sessionId === this.state.hostId &&
        this.matchManager.getState() === "WAITING"
      ) {
        void this.changeArena(request.data.arena);
      }
    });

    this.onMessage(TEAM_MESSAGE, (client, payload: unknown) => {
      const request = TeamRequestSchema.safeParse(payload);
      const player = this.state.players.get(client.sessionId);
      if (
        !request.success ||
        !player ||
        this.matchManager.getMode() !== "teams" ||
        this.matchManager.getState() !== "WAITING"
      ) {
        return;
      }
      // Uneven for a moment is fine: that is how full teams trade players.
      player.team = request.data.team;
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
        this.startRematch();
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
      this.movementController?.catchUp(
        client.sessionId,
        player,
        this.inputBuffer
      );
      const result = this.weaponStateManager.handleFireRequest(
        client.sessionId,
        payload,
        player
      );
      if (!result.accepted) {
        return;
      }
      this.vitals.endProtection(player);
      const hits = this.resolveShot(
        result.shotEvent,
        result.viewTick
      );
      const damageResult = this.damageManager.processShotHits(
        hits.filter(
          (hit) =>
            hit.hitType !== "player" ||
            !this.vitals.isProtected(hit.targetSessionId)
        ),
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
        this.vitals.onDamaged(damaged.targetSessionId);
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
        const firstHit = hits.find(
          (hit) =>
            hit.hitType === "player" && !this.vitals.isProtected(hit.targetSessionId)
        );
        const confirmEvent: ShotHitConfirmedEvent = {
          weaponId: result.shotEvent.weaponId,
          shotSequence: result.shotEvent.shotSequence,
          hitCount: damageResult.damagedEvents.length,
          eliminated: damageResult.eliminatedEvents.length > 0,
          damage: damageResult.damagedEvents.reduce(
            (sum, event) => sum + event.appliedDamage,
            0
          ),
          isHeadshot: damageResult.damagedEvents.some(
            (event) => event.isHeadshot === true
          ),
          ...(firstHit
            ? {
                hitPoint: {
                  x: firstHit.positionX,
                  y: firstHit.positionY,
                  z: firstHit.positionZ,
                },
              }
            : {}),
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
        this.matchManager.recordTeamKill(
          this.state.players.get(eliminated.attackerSessionId)?.team ?? 0
        );
        this.syncTeamScores();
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
          this.enterFinishedState();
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
      if (this.matchManager.getState() === "FINISHED") {
        this.nextArenaRemaining -= deltaSeconds;
        if (this.nextArenaRemaining <= 0) {
          this.nextArenaRemaining = Infinity;
          const next = ARENA_IDS.indexOf(this.wantedArena) + 1;
          void this.changeArena(ARENA_IDS[next % ARENA_IDS.length]);
        }
        this.lobbyReturnRemaining -= deltaSeconds;
        if (this.lobbyReturnRemaining <= 0) {
          this.resetMatchToLobby();
        }
        return;
      }
      if (!this.matchManager.isMatchInProgress()) {
        return;
      }
      if (this.matchManager.updateMatchTimer(deltaSeconds, this.state.players)) {
        this.enterFinishedState();
        return;
      }
      const readyToRespawn = this.respawnManager.update(deltaSeconds);
      for (const sessionId of readyToRespawn) {
        this.respawnPlayer(sessionId);
      }
      const steps = this.movementController.update(
        deltaSeconds,
        this.state.players,
        this.inputBuffer
      );
      if (steps > 0 && this.playerPhysics) {
        this.state.serverTick += steps;
        this.lagCompensator.record(this.state.serverTick, this.playerPhysics);
      }
      this.vitals.update(deltaSeconds, this.state.players);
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
      `[GameRoom] Created room ${this.roomId} (maxPlayers=${this.maxClients}, simHz=60, patchHz=${AUTHORITATIVE_REPLICATION_HZ})`
    );
  }

  /** Moves everyone to another arena, between matches only. */
  private async changeArena(arena: ArenaId): Promise<void> {
    if (arena === this.wantedArena) {
      return;
    }
    this.wantedArena = arena;
    let physicsWorld: ServerPhysicsWorld;
    try {
      physicsWorld = await ServerPhysicsWorld.createArena(arena);
    } catch (error) {
      console.error(`[GameRoom] ${arena} did not load (room=${this.roomId})`, error);
      if (this.wantedArena === arena) {
        this.wantedArena = this.currentArena;
      }
      return;
    }
    const matchState = this.matchManager.getState();
    const isBetweenMatches = matchState === "WAITING" || matchState === "FINISHED";
    // Meanwhile the host may have picked again, or a match may have begun.
    if (
      this.isDisposed ||
      this.wantedArena !== arena ||
      this.currentArena === arena ||
      !isBetweenMatches
    ) {
      physicsWorld.dispose();
      if (!isBetweenMatches) {
        this.wantedArena = this.currentArena;
      }
      return;
    }
    this.enterArena(arena, physicsWorld);
    // Nobody is ready for an arena that their device has yet to load.
    this.matchManager.resetAllReadiness(this.state.players);
    this.updateLobbyEligibility();
    console.log(`[GameRoom] Arena is now ${arena} (room=${this.roomId})`);
  }

  private enterArena(arena: ArenaId, physicsWorld: ServerPhysicsWorld): void {
    this.hitDetection?.clear();
    this.movementController?.clear();
    this.playerPhysics?.dispose();
    this.physicsWorld?.dispose();
    this.inputBuffer.clear();
    this.lagCompensator.clear();

    this.currentArena = arena;
    this.state.arena = arena;
    this.spawns = ARENAS[arena].spawns;
    this.respawnManager.setSpawns(this.spawns);
    this.physicsWorld = physicsWorld;
    this.playerPhysics = new ServerPlayerPhysics(physicsWorld);
    this.hitDetection = new ServerHitDetection(physicsWorld, this.playerPhysics);
    this.movementController = new ServerMovementController(
      physicsWorld,
      this.playerPhysics
    );

    let spawnIndex = 0;
    for (const [sessionId, player] of this.state.players.entries()) {
      const spawn = this.spawns[spawnIndex++ % this.spawns.length];
      const body = this.playerPhysics.createPlayer(sessionId, spawn);
      this.hitDetection.registerPlayer(sessionId, body.collider.handle);
      this.moveToSpawn(sessionId, player, spawn);
    }
  }

  override onJoin(
    client: Client,
    options?: { name?: unknown; characterId?: unknown }
  ): void {
    const team = this.pickTeam();
    const spawn = this.pickJoinSpawn(client.sessionId, team);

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
    player.team = team;
    player.name = this.pickPlayerName(options?.name);
    player.characterId = this.pickCharacterId(options?.characterId);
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
    player.peek = 0;
    player.isGrounded = false;
    player.isAlive = true;
    player.lastProcessedInputSequence = -1;
    player.equippedWeaponId = initialWeaponState.equippedWeaponId;
    player.isReloading = initialWeaponState.isReloading;
    player.isReady = false;
    player.rematchVote = false;
    this.scoreManager.initializePlayer(player);

    this.state.players.set(client.sessionId, player);
    if (this.matchManager.isMatchInProgress()) {
      this.vitals.protect(player);
    }
    this.state.serverTimeMs = Date.now();
    this.updateLobbyEligibility();

    console.log(
      `[GameRoom] Player joined: ${client.sessionId} at ${spawn.id} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients})`
    );
  }

  /** Connection lost: hold the player's place, score and weapons for a while. */
  override onDrop(client: Client, code?: number): void {
    this.setConnected(client, false);
    this.logConnection("Connection lost", client, code);
    this.allowReconnection(client, COMBAT_CONFIG.reconnectWindowSeconds).catch(
      () => {
        // Window expired; Colyseus follows up with onLeave.
      }
    );
  }

  override onReconnect(client: Client): void {
    this.setConnected(client, true);
    this.logConnection("Player is back", client);
    const ownerSnapshot = this.weaponStateManager.getOwnerSnapshot(
      client.sessionId
    );
    if (ownerSnapshot) {
      client.send(OWNER_WEAPON_STATE_MESSAGE, ownerSnapshot);
    }
  }

  private logConnection(event: string, client: Client, code?: number): void {
    const reason = code === undefined ? "" : `, code=${code}`;
    console.log(
      `[GameRoom] ${event}: ${client.sessionId} (room=${this.roomId}, match=${this.state.matchState}${reason})`
    );
  }

  private setConnected(client: Client, isConnected: boolean): void {
    const player = this.state.players.get(client.sessionId);
    if (player) {
      player.isConnected = isConnected;
      this.updateLobbyEligibility();
    }
  }

  override onLeave(client: Client, code?: number): void {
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
    this.lagCompensator.forget(client.sessionId);
    this.vitals.removePlayer(client.sessionId);
    this.movementController?.removePlayer(client.sessionId);
    this.playerPhysics?.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (
      this.matchManager.isMatchInProgress() &&
      this.state.players.size > 0 &&
      !this.matchManager.hasOpponents(this.state.players)
    ) {
      this.matchManager.completeMatch("OPPONENTS_LEFT", this.state.players);
      this.enterFinishedState();
    } else if (this.matchManager.getState() === "FINISHED") {
      this.shortenLobbyReturnWhenAlone();
      const rematchStatus = this.rematchManager.getStatus(
        this.matchManager.getState(),
        this.state.players
      );
      if (rematchStatus.approved) {
        this.startRematch();
      } else {
        this.syncMatchSchema();
      }
    } else {
      this.updateLobbyEligibility();
    }

    console.log(
      `[GameRoom] Player left: ${client.sessionId} (room=${this.roomId}, players=${this.state.players.size}/${this.maxClients}, code=${code})`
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
    this.lagCompensator.clear();
    this.vitals.clear();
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
    this.inputBuffer.removePlayer(sessionId);
    const feet = this.moveToSpawn(sessionId, player, spawn);
    const restoredWeapons = this.weaponStateManager.resetPlayer(
      sessionId,
      true
    );
    this.lagCompensator.forget(sessionId);
    this.damageManager.resetPlayer(sessionId);
    this.scoreManager.markRespawned(sessionId);

    player.health = player.maxHealth;
    player.isAlive = true;
    this.vitals.protect(player);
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

  /** Puts a player down at a corner, standing still. */
  private moveToSpawn(
    sessionId: string,
    player: PlayerState,
    spawn: ArenaSpawnConfig
  ): { x: number; y: number; z: number } {
    const feet = this.playerPhysics?.respawnPlayer(sessionId, spawn) ?? spawn;
    this.movementController?.resetPlayer(sessionId, spawn.yaw, spawn.pitch);
    player.positionX = feet.x;
    player.positionY = feet.y;
    player.positionZ = feet.z;
    player.velocityX = 0;
    player.velocityY = 0;
    player.velocityZ = 0;
    player.yaw = spawn.yaw;
    player.pitch = spawn.pitch;
    player.isMoving = false;
    player.isSprinting = false;
    player.isCrouching = false;
    player.peek = 0;
    player.isGrounded = false;
    player.lastProcessedInputSequence = -1;
    return feet;
  }

  /** Everyone voted for it, so nobody has to ready up again. */
  private startRematch(): void {
    if (!this.resetMatchToLobby()) {
      return;
    }
    for (const player of this.state.players.values()) {
      player.isReady = true;
    }
    this.updateLobbyEligibility();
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
      this.lagCompensator.clear();
      this.vitals.clear(this.state.players);
      this.lobbyReturnRemaining = 0;
      this.nextArenaRemaining = Infinity;
      this.state.lobbyReturnAtMs = 0;
      let spawnIndex = 0;

      for (const [sessionId, player] of this.state.players.entries()) {
        const spawn =
          this.spawns[spawnIndex % this.spawns.length];
        spawnIndex++;

        this.moveToSpawn(sessionId, player, spawn);
        const restoredWeapons = this.weaponStateManager.resetPlayer(sessionId);
        this.scoreManager.initializePlayer(player);

        player.health = player.maxHealth;
        player.isAlive = true;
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

  private resolveShot(
    shot: Omit<WeaponShotEvent, "hits">,
    viewTick: number | null
  ): ShotHitResult[] {
    const { hitDetection, playerPhysics } = this;
    if (!hitDetection || !playerPhysics) {
      return [];
    }
    const weapon = WEAPONS[shot.weaponId];
    const accuracy = this.movementController?.getAccuracy(shot.shooterSessionId);
    const spreadRadians =
      accuracy?.getSpreadRadians(weapon) ?? weapon.spreadRadians;
    accuracy?.recordShot(weapon);
    return this.lagCompensator.rewindWhile(
      viewTick,
      this.state.serverTick,
      shot.shooterSessionId,
      playerPhysics,
      () =>
        hitDetection.resolveShot(
          { ...shot, spreadRadians },
          this.state.players,
          createShotRng(shot.shotSequence)
        )
    );
  }

  /** The team that needs someone most; 0 when there are no teams. */
  private pickTeam(): number {
    if (this.matchManager.getMode() !== "teams") {
      return 0;
    }
    const [one, two] = TEAMS.map((team) =>
      countTeam(this.state.players.values(), team)
    );
    return two < one ? 2 : 1;
  }

  /** Teams start on their own side of the arena, one corner for each player. */
  private placeTeams(): void {
    for (const team of TEAMS) {
      const corners = this.spawns.filter(
        (spawn) => spawn.z < 0 === (team === 1)
      );
      for (const [sessionId, player] of this.state.players.entries()) {
        if (player.team === team) {
          this.moveToSpawn(sessionId, player, corners.shift() ?? this.spawns[0]);
        }
      }
    }
  }

  private syncTeamScores(): void {
    [this.state.teamOneScore, this.state.teamTwoScore] =
      this.matchManager.getTeamScores();
  }

  private pickJoinSpawn(sessionId: string, team: number): ArenaSpawnConfig {
    if (this.matchManager.isMatchInProgress()) {
      const newcomer = new PlayerState();
      newcomer.team = team;
      return this.respawnManager.selectSpawnPoint(
        new Map([...this.state.players, [sessionId, newcomer]]),
        sessionId
      );
    }
    const isFree = (spawn: ArenaSpawnConfig): boolean => {
      for (const player of this.state.players.values()) {
        if (
          Math.hypot(player.positionX - spawn.x, player.positionZ - spawn.z) < 2
        ) {
          return false;
        }
      }
      return true;
    };
    return this.spawns.find(isFree) ?? this.spawns[0];
  }

  private pickPlayerName(requested: unknown): string {
    const taken = new Set<string>();
    for (const player of this.state.players.values()) {
      taken.add(player.name.toLowerCase());
    }
    const base = sanitizePlayerName(requested) || "Rookie";
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      name = `${base} ${n}`;
    }
    return name;
  }

  /** The requested character, unless someone here already wears it. */
  private pickCharacterId(requested: unknown): number {
    const taken = new Set<number>();
    for (const player of this.state.players.values()) {
      taken.add(player.characterId);
    }
    if (
      typeof requested === "number" &&
      Number.isInteger(requested) &&
      requested >= 0 &&
      requested < CHARACTER_COUNT &&
      !taken.has(requested)
    ) {
      return requested;
    }
    let id = 0;
    while (taken.has(id)) {
      id++;
    }
    return id;
  }

  private enterFinishedState(): void {
    this.respawnManager.clear();
    this.inputBuffer.clear();
    this.vitals.clear(this.state.players);
    this.setLobbyReturn(COMBAT_CONFIG.lobbyReturnSeconds);
    if (!this.state.isPrivate) {
      // Strangers cannot agree on an arena, so they take turns.
      this.nextArenaRemaining = NEXT_ARENA_DELAY_SECONDS;
    }
    this.shortenLobbyReturnWhenAlone();
    this.syncMatchSchema();
  }

  /** Nobody gets stuck on the results screen waiting for a missing vote. */
  private setLobbyReturn(seconds: number): void {
    this.lobbyReturnRemaining = seconds;
    this.state.lobbyReturnAtMs = Date.now() + seconds * 1000;
  }

  private shortenLobbyReturnWhenAlone(): void {
    if (
      this.state.players.size < GAME_CONFIG.minPlayersToStart &&
      this.lobbyReturnRemaining > COMBAT_CONFIG.lobbyReturnAloneSeconds
    ) {
      this.setLobbyReturn(COMBAT_CONFIG.lobbyReturnAloneSeconds);
    }
  }

  private updateLobbyEligibility(): void {
    if (this.matchManager.getState() === "COUNTDOWN") {
      const stillEligible =
        this.matchManager.hasFullSides(this.state.players) &&
        this.matchManager.isEveryoneReady(this.state.players);
      if (!stillEligible) {
        this.matchManager.cancelCountdown();
      }
    }

    if (this.matchManager.getState() === "WAITING") {
      if (this.matchManager.evaluateStartEligibility(this.state.players)) {
        this.matchManager.startCountdown(this.state.players);
        if (this.matchManager.getMode() === "teams") {
          this.placeTeams();
        }
      }
    }

    this.syncMatchSchema();
  }

  private syncMatchSchema(): void {
    this.state.mode = this.matchManager.getMode();
    this.state.minPlayers = this.matchManager.getMinPlayers();
    this.state.hostId = this.state.players.keys().next().value ?? "";
    this.syncTeamScores();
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
