import { MapSchema, Schema, type } from "@colyseus/schema";
import { DEFAULT_ARENA_ID, GAME_CONFIG } from "@combat-zone/game-config";
import { SERVER_ID } from "../../serverId.js";

export class PlayerState extends Schema {
  @type("string") sessionId: string = "";
  @type("string") name: string = "";
  @type("number") characterId: number = 0;
  @type("boolean") isSpawnProtected: boolean = false;
  @type("number") joinedAt: number = 0;
  @type("number") positionX: number = 0;
  @type("number") positionY: number = 0;
  @type("number") positionZ: number = 0;
  @type("number") velocityX: number = 0;
  @type("number") velocityY: number = 0;
  @type("number") velocityZ: number = 0;
  @type("number") yaw: number = 0;
  @type("number") pitch: number = 0;
  @type("number") health: number = GAME_CONFIG.startingHealth;
  @type("number") maxHealth: number = GAME_CONFIG.startingHealth;
  @type("boolean") isMoving: boolean = false;
  @type("boolean") isSprinting: boolean = false;
  @type("boolean") isCrouching: boolean = false;
  @type("number") peek: number = 0;
  @type("boolean") isGrounded: boolean = false;
  @type("boolean") isAlive: boolean = true;
  @type("number") lastProcessedInputSequence: number = -1;
  @type("string") equippedWeaponId: string = "pulse_rifle";
  @type("boolean") isReloading: boolean = false;
  @type("number") kills: number = 0;
  @type("number") deaths: number = 0;
  @type("number") score: number = 0;
  @type("boolean") isReady: boolean = false;
  @type("boolean") rematchVote: boolean = false;
  @type("boolean") isConnected: boolean = true;
  @type("number") team: number = 0;
}

export class GameRoomState extends Schema {
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  @type("string") serverId: string = SERVER_ID;
  @type("number") minPlayers: number = GAME_CONFIG.minPlayersToStart;
  @type("number") maxPlayers: number = GAME_CONFIG.maxPlayersPerRoom;
  @type("number") matchId: number = 0;
  @type("string") matchState: string = "WAITING";
  @type("boolean") canStartMatch: boolean = false;
  @type("number") countdownEndsAtMs: number = 0;
  @type("number") matchEndsAtMs: number = 0;
  @type("number") serverTimeMs: number = 0;
  @type("number") serverTick: number = 0;
  @type("number") lobbyReturnAtMs: number = 0;
  @type("string") matchEndReason: string = "";
  @type("string") matchOutcome: string = "";
  @type("string") matchResultJson: string = "";
  @type("number") rematchVoteCount: number = 0;
  @type("number") rematchRequiredVotes: number = 0;
  @type("boolean") canRematch: boolean = false;
  @type("string") mode: string = "ffa";
  @type("string") arena: string = DEFAULT_ARENA_ID;
  @type("boolean") isPrivate: boolean = false;
  @type("string") hostId: string = "";
  @type("number") teamOneScore: number = 0;
  @type("number") teamTwoScore: number = 0;
}
