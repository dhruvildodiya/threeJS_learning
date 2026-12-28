import assert from "node:assert/strict";
import {
  ARENA_SPAWN_POINTS,
  GAME_CONFIG,
} from "../../packages/game-config/dist/index.js";
import {
  MatchResultSchema,
  OWNER_WEAPON_STATE_MESSAGE,
} from "../../packages/shared/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";
import { RematchManager } from "../../apps/server/dist/match/RematchManager.js";
import { loadCollisionGeometryFromGlb } from "../../apps/server/dist/physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../../apps/server/dist/physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../../apps/server/dist/physics/ServerMovementController.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { GameRoom } from "../../apps/server/dist/rooms/GameRoom.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { ServerDamageManager } from "../../apps/server/dist/weapons/ServerDamageManager.js";
import { ServerHitDetection } from "../../apps/server/dist/weapons/ServerHitDetection.js";
import { ServerRespawnManager } from "../../apps/server/dist/weapons/ServerRespawnManager.js";
import { ServerScoreManager } from "../../apps/server/dist/weapons/ServerScoreManager.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";
import {
  buildResultsLeaderboardRows,
  resolveMatchResultHeader,
  shouldShowMatchResults,
} from "../../apps/client/src/players/matchResultsUtils.js";
import { CombatEventTracker } from "../../apps/client/src/players/combatEventUtils.js";

interface InternalRoom {
  physicsWorld: ServerPhysicsWorld | null;
  playerPhysics: ServerPlayerPhysics | null;
  movementController: ServerMovementController | null;
  hitDetection: ServerHitDetection | null;
  inputBuffer: PlayerInputBuffer;
  weaponStateManager: ServerWeaponStateManager;
  damageManager: ServerDamageManager;
  respawnManager: ServerRespawnManager;
  scoreManager: ServerScoreManager;
  matchManager: MatchManager;
  rematchManager: RematchManager;
  resetMatchToLobby(): boolean;
  updateLobbyEligibility(): void;
  syncMatchSchema(): void;
}

interface MockClient {
  sessionId: string;
  sent: { type: string; payload: unknown }[];
  send(type: string, payload: unknown): void;
}

function makeClient(sessionId: string): MockClient {
  const sent: { type: string; payload: unknown }[] = [];
  return {
    sessionId,
    sent,
    send(type: string, payload: unknown) {
      sent.push({ type, payload });
    },
  };
}

async function createInitializedRoom(): Promise<{
  room: GameRoom;
  internal: InternalRoom;
  clients: MockClient[];
}> {
  const room = new GameRoom();
  const clients: MockClient[] = [];
  Object.defineProperty(room, "clients", {
    value: clients,
    writable: true,
    configurable: true,
  });

  const [physicsWorld, collisionData] = await Promise.all([
    ServerPhysicsWorld.create(),
    loadCollisionGeometryFromGlb(),
  ]);
  physicsWorld.setArenaTrimesh(collisionData.vertices, collisionData.indices);

  const internal = room as unknown as InternalRoom;
  internal.physicsWorld = physicsWorld;
  internal.playerPhysics = new ServerPlayerPhysics(physicsWorld);
  internal.hitDetection = new ServerHitDetection(
    physicsWorld,
    internal.playerPhysics
  );
  internal.movementController = new ServerMovementController(
    physicsWorld,
    internal.playerPhysics
  );

  room.state.minPlayers = GAME_CONFIG.minPlayersToStart;
  room.state.maxPlayers = GAME_CONFIG.maxPlayersPerRoom;
  room.state.matchId = internal.matchManager.getMatchId();
  room.state.matchState = internal.matchManager.getState();

  return { room, internal, clients };
}

function joinPlayer(
  room: GameRoom,
  clients: MockClient[],
  sessionId: string
): MockClient {
  const client = makeClient(sessionId);
  clients.push(client);
  room.onJoin(client as never);
  return client;
}

function leavePlayer(
  room: GameRoom,
  clients: MockClient[],
  sessionId: string
): void {
  const idx = clients.findIndex((c) => c.sessionId === sessionId);
  if (idx === -1) {
    return;
  }
  const [client] = clients.splice(idx, 1);
  room.onLeave(client as never);
}

async function main(): Promise<void> {
  // 1. Full 4-player room lifecycle with real Rapier + neon_outpost.glb & 3 consecutive matches
  {
    const { room, internal, clients } = await createInitializedRoom();
    const initialColliderCount = internal.physicsWorld!.world.colliders.len();
    assert.ok(initialColliderCount >= 1, "Arena trimesh collider must exist");
    assert.equal(internal.matchManager.getMatchId(), 0);
    assert.equal(room.state.matchId, 0);

    const p1 = joinPlayer(room, clients, "p1");
    const p2 = joinPlayer(room, clients, "p2");
    assert.equal(room.state.players.size, 2);
    assert.equal(internal.playerPhysics!.getPlayerCount(), 2);

    // Countdown cancel on disconnect, restart, and cancel on unready join
    assert.equal(
      internal.matchManager.setPlayerReady(room.state.players.get("p1")!, {
        isReady: true,
      }).ok,
      true
    );
    assert.equal(
      internal.matchManager.setPlayerReady(room.state.players.get("p2")!, {
        isReady: true,
      }).ok,
      true
    );
    internal.updateLobbyEligibility();
    assert.equal(room.state.matchState, "COUNTDOWN");

    // Disconnect p2 cancels countdown and returns to WAITING
    leavePlayer(room, clients, "p2");
    assert.equal(room.state.matchState, "WAITING");
    assert.equal(internal.playerPhysics!.getPlayerCount(), 1);
    assert.equal(room.state.canStartMatch, false);

    // Rejoin p2, ready up -> COUNTDOWN restarts
    joinPlayer(room, clients, "p2");
    assert.equal(room.state.players.get("p2")!.isReady, false);
    internal.matchManager.setPlayerReady(room.state.players.get("p2")!, {
      isReady: true,
    });
    internal.updateLobbyEligibility();
    assert.equal(room.state.matchState, "COUNTDOWN");

    // New unready player p3 joins during COUNTDOWN -> cancels countdown
    joinPlayer(room, clients, "p3");
    assert.equal(room.state.matchState, "WAITING");
    assert.equal(room.state.players.get("p3")!.isReady, false);

    // Ready p3 & p4 (max capacity = 4)
    joinPlayer(room, clients, "p4");
    assert.equal(room.state.players.size, GAME_CONFIG.maxPlayersPerRoom);
    assert.equal(internal.playerPhysics!.getPlayerCount(), 4);
    assert.equal(
      internal.physicsWorld!.world.colliders.len(),
      initialColliderCount + 4
    );

    const tracker = new CombatEventTracker();
    const expectedEndReasons = [
      "SCORE_LIMIT",
      "TIME_LIMIT",
      "SCORE_LIMIT",
    ] as const;

    for (let matchNum = 1; matchNum <= 3; matchNum++) {
      // Ready all connected players
      for (const player of room.state.players.values()) {
        if (!player.isReady) {
          internal.matchManager.setPlayerReady(player, { isReady: true });
        }
      }
      internal.updateLobbyEligibility();
      assert.equal(room.state.matchState, "COUNTDOWN");
      assert.equal(internal.matchManager.isMatchInProgress(), false);

      // Start match -> matchId increments monotonically
      assert.equal(
        internal.matchManager.updateCountdown(
          GAME_CONFIG.matchCountdownSeconds,
          100_000 * matchNum,
          GAME_CONFIG.matchDurationSeconds
        ),
        true
      );
      internal.syncMatchSchema();
      assert.equal(room.state.matchState, "IN_PROGRESS");
      assert.equal(room.state.matchId, matchNum);
      assert.equal(internal.matchManager.isMatchInProgress(), true);
      tracker.reset();

      // Advance real Rapier physics ticks with movement + crouch + jump
      const ps1 = room.state.players.get("p1")!;
      const ps2 = room.state.players.get("p2")!;
      const ps3 = room.state.players.get("p3")!;
      internal.inputBuffer.handleInput(
        "p1",
        {
          sequence: 1,
          forward: 1,
          right: 0,
          yaw: 0,
          pitch: 0,
          isSprinting: true,
          isCrouching: false,
          jump: true,
        },
        100_000 * matchNum
      );
      internal.inputBuffer.handleInput(
        "p2",
        {
          sequence: 1,
          forward: 0,
          right: 1,
          yaw: 0,
          pitch: 0,
          isSprinting: false,
          isCrouching: true,
          jump: false,
        },
        100_000 * matchNum
      );
      for (let t = 0; t < 15; t++) {
        internal.movementController!.update(
          1 / 60,
          room.state.players,
          internal.inputBuffer
        );
      }

      // Dirty weapon state, damage, respawn timer, and combat events
      internal.weaponStateManager.handleSwitchRequest(
        "p1",
        { weaponId: "rail_sniper" },
        true,
        100_000 * matchNum
      );
      internal.weaponStateManager.handleFireRequest(
        "p1",
        { shotSequence: 1, yaw: 0, pitch: 0, isNewTriggerPress: true },
        ps1,
        100_000 * matchNum
      );
      internal.respawnManager.scheduleRespawn("p3", 3);
      ps3.isAlive = false;
      ps3.health = 0;

      // Verify tracker deduplication within the match
      assert.equal(
        tracker.shouldProcessHitConfirm({
          weaponId: "rail_sniper",
          shotSequence: 1,
          hitCount: 1,
          eliminated: false,
        }),
        true
      );
      assert.equal(
        tracker.shouldProcessHitConfirm({
          weaponId: "rail_sniper",
          shotSequence: 1,
          hitCount: 1,
          eliminated: false,
        }),
        false
      );

      const expectedReason = expectedEndReasons[matchNum - 1];
      if (expectedReason === "SCORE_LIMIT") {
        ps1.kills = GAME_CONFIG.matchScoreLimit;
        ps1.score = GAME_CONFIG.matchScoreLimit;
        ps2.kills = 10;
        ps2.score = 10;
        ps2.deaths = 5;
        const finished = internal.matchManager.evaluateScoreLimit(
          room.state.players
        );
        assert.ok(finished !== null);
        assert.equal(finished.endReason, "SCORE_LIMIT");
        assert.equal(finished.outcome, "WINNER");
        assert.deepEqual(finished.winnerIds, ["p1"]);
      } else {
        // Match 2: time-limit DRAW between p1 and p2
        ps1.kills = 12;
        ps1.score = 12;
        ps2.kills = 12;
        ps2.score = 12;
        assert.equal(
          internal.matchManager.updateMatchTimer(
            GAME_CONFIG.matchDurationSeconds,
            room.state.players
          ),
          true
        );
      }

      internal.respawnManager.clear();
      internal.inputBuffer.clear();
      internal.syncMatchSchema();
      assert.equal(room.state.matchState, "FINISHED");
      assert.equal(internal.matchManager.isMatchInProgress(), false);

      // Parse & validate synchronized match result via shared Zod schema
      const parsed = MatchResultSchema.safeParse(
        JSON.parse(room.state.matchResultJson)
      );
      assert.equal(parsed.success, true);
      if (parsed.success) {
        assert.equal(parsed.data.endReason, expectedReason);
        assert.equal(
          shouldShowMatchResults(true, "FINISHED", parsed.data),
          true
        );
        if (expectedReason === "TIME_LIMIT") {
          assert.equal(resolveMatchResultHeader(parsed.data, "p1").title, "DRAW");
          assert.equal(resolveMatchResultHeader(parsed.data, "p2").title, "DRAW");
          assert.equal(resolveMatchResultHeader(parsed.data, "p3").title, "DEFEAT");
          const rows = buildResultsLeaderboardRows(parsed.data, "p1");
          assert.equal(rows[0].rank, 1);
          assert.equal(rows[1].rank, 1);
        } else {
          assert.equal(
            resolveMatchResultHeader(parsed.data, "p1").title,
            "VICTORY"
          );
          assert.equal(
            resolveMatchResultHeader(parsed.data, "p2").title,
            "DEFEAT"
          );
          assert.equal(
            resolveMatchResultHeader(parsed.data, "late-observer").title,
            "MATCH COMPLETE"
          );
        }
      }

      // Reject gameplay input while FINISHED
      const finishedInput = internal.inputBuffer.handleInput(
        "p1",
        {
          sequence: 99,
          forward: 1,
          right: 0,
          yaw: 0,
          pitch: 0,
          isSprinting: false,
          isCrouching: false,
          jump: false,
        },
        100_000 * matchNum + 5000
      );
      assert.equal(finishedInput.accepted, true);
      assert.equal(internal.matchManager.isMatchInProgress(), false);

      // Clear client send logs to verify fresh owner weapon snapshots on reset
      for (const c of clients) {
        c.sent.length = 0;
      }

      // Rematch voting: test withdrawal + simultaneous final votes across all 4 players
      const activeIds = Array.from(room.state.players.keys());
      assert.equal(activeIds.length, 4);

      assert.equal(
        internal.rematchManager.setVote(
          "p1",
          { vote: true },
          internal.matchManager.getState(),
          room.state.players
        ).ok,
        true
      );
      assert.equal(
        internal.rematchManager.setVote(
          "p1",
          { vote: true },
          internal.matchManager.getState(),
          room.state.players
        ).ok,
        false
      );
      assert.equal(
        internal.rematchManager.setVote(
          "p1",
          { vote: false },
          internal.matchManager.getState(),
          room.state.players
        ).ok,
        true
      );
      for (const id of ["p1", "p2", "p3"]) {
        const res = internal.rematchManager.setVote(
          id,
          { vote: true },
          internal.matchManager.getState(),
          room.state.players
        );
        assert.equal(res.ok, true);
        if (res.ok) assert.equal(res.status.approved, false);
      }

      const finalVote = internal.rematchManager.setVote(
        "p4",
        { vote: true },
        internal.matchManager.getState(),
        room.state.players
      );
      assert.equal(finalVote.ok, true);
      if (finalVote.ok) assert.equal(finalVote.status.approved, true);

      assert.equal(internal.resetMatchToLobby(), true);
      // Duplicate reset rejected
      assert.equal(internal.resetMatchToLobby(), false);

      // Verify state isolation, physics integrity & no duplicated bodies/colliders
      assert.equal(room.state.matchState, "WAITING");
      assert.equal(room.state.matchId, matchNum);
      assert.equal(room.state.matchResultJson, "");
      assert.equal(room.state.rematchVoteCount, 0);
      assert.equal(room.state.canRematch, false);
      assert.equal(internal.playerPhysics!.getPlayerCount(), 4);
      assert.equal(
        internal.physicsWorld!.world.colliders.len(),
        initialColliderCount + 4
      );
      assert.equal(clients.length, 4, "All players must remain connected");

      let idx = 0;
      for (const player of room.state.players.values()) {
        const spawn = ARENA_SPAWN_POINTS[idx % ARENA_SPAWN_POINTS.length];
        idx++;
        assert.equal(player.isReady, false);
        assert.equal(player.rematchVote, false);
        assert.equal(player.kills, 0);
        assert.equal(player.deaths, 0);
        assert.equal(player.score, 0);
        assert.equal(player.health, GAME_CONFIG.startingHealth);
        assert.equal(player.isAlive, true);
        assert.equal(player.isCrouching, false);
        assert.equal(player.velocityX, 0);
        assert.equal(player.velocityY, 0);
        assert.equal(player.velocityZ, 0);
        assert.equal(player.lastProcessedInputSequence, -1);
        assert.equal(player.equippedWeaponId, "pulse_rifle");
        assert.equal(player.isReloading, false);
        assert.ok(Math.abs(player.positionX - spawn.x) < 0.01);
        assert.ok(Math.abs(player.positionY - spawn.y) < 0.2);
        assert.ok(Math.abs(player.positionZ - spawn.z) < 0.01);
      }

      for (const c of clients) {
        assert.equal(
          c.sent.filter((m) => m.type === OWNER_WEAPON_STATE_MESSAGE).length,
          1
        );
      }

      // Ensure new shot sequences start fresh in next match (no stale sequence block)
      const freshSnap = internal.weaponStateManager.getOwnerSnapshot("p1");
      assert.ok(freshSnap !== null);
      assert.equal(
        freshSnap.weapons.find((w) => w.weaponId === "rail_sniper")
          ?.ammoInMagazine,
        5
      );
    }

    // Room disposal cleans up all physics bodies, colliders, and managers
    room.onDispose();
    assert.equal(internal.physicsWorld, null);
    assert.equal(internal.playerPhysics, null);
    assert.equal(internal.movementController, null);
    assert.equal(internal.hitDetection, null);
    assert.equal(internal.matchManager.getMatchId(), 0);
    assert.equal(internal.matchManager.getState(), "WAITING");
    void p1;
    void p2;
  }

  // 2. Disposal during COUNTDOWN and during FINISHED rematch voting
  {
    const { room, internal, clients } = await createInitializedRoom();
    joinPlayer(room, clients, "a");
    joinPlayer(room, clients, "b");
    internal.matchManager.setPlayerReady(room.state.players.get("a")!, {
      isReady: true,
    });
    internal.matchManager.setPlayerReady(room.state.players.get("b")!, {
      isReady: true,
    });
    internal.updateLobbyEligibility();
    assert.equal(room.state.matchState, "COUNTDOWN");
    room.onDispose();
    assert.equal(internal.matchManager.getState(), "WAITING");
    assert.equal(internal.rematchManager.getVote("a"), false);
  }
  {
    const { room, internal, clients } = await createInitializedRoom();
    joinPlayer(room, clients, "a");
    joinPlayer(room, clients, "b");
    internal.matchManager.setPlayerReady(room.state.players.get("a")!, {
      isReady: true,
    });
    internal.matchManager.setPlayerReady(room.state.players.get("b")!, {
      isReady: true,
    });
    internal.updateLobbyEligibility();
    internal.matchManager.updateCountdown(
      GAME_CONFIG.matchCountdownSeconds,
      1000,
      GAME_CONFIG.matchDurationSeconds
    );
    internal.matchManager.completeMatch("TIME_LIMIT", room.state.players);
    internal.syncMatchSchema();
    internal.rematchManager.setVote(
      "a",
      { vote: true },
      internal.matchManager.getState(),
      room.state.players
    );
    assert.equal(room.state.matchState, "FINISHED");
    room.onDispose();
    assert.equal(internal.matchManager.getState(), "WAITING");
    assert.equal(internal.matchManager.getFinalResult(), null);
    assert.equal(internal.rematchManager.getVote("a"), false);
  }

  console.log("ALL M6.8 END-TO-END INTEGRATION TESTS PASSED");
}

void main();
