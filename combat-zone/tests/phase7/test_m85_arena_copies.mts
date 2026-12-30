// Rooms play in copies of one prepared arena and never step it: stepping makes
// Node spend over 200 MB on optimising Rapier's solver. Movement must not change.
import assert from "node:assert/strict";
import {
  ARENA_SPAWN_POINTS,
  createShotRng,
} from "../../packages/game-config/dist/index.js";
import { loadCollisionGeometryFromGlb } from "../../apps/server/dist/physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../../apps/server/dist/physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../../apps/server/dist/physics/ServerMovementController.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

function populate(arena: ServerPhysicsWorld) {
  const physics = new ServerPlayerPhysics(arena);
  const controller = new ServerMovementController(arena, physics);
  const inputs = new PlayerInputBuffer();
  const players = new Map<string, PlayerState>();
  ARENA_SPAWN_POINTS.forEach((spawn, i) => {
    const player = new PlayerState();
    player.isAlive = true;
    physics.createPlayer(`p${i}`, spawn);
    controller.addPlayer(`p${i}`, spawn.yaw, 0);
    players.set(`p${i}`, player);
  });
  return {
    players,
    tick(step: number, yaws: readonly number[]) {
      [...players.keys()].forEach((id, i) =>
        inputs.handleInput(
          id,
          {
            sequence: step,
            forward: 1,
            right: step % 240 < 120 ? 1 : -1,
            yaw: yaws[i]!,
            pitch: 0,
            isSprinting: step % 300 < 150,
            isCrouching: step % 500 > 420,
            jump: step % 90 === 0,
          },
          step * 17
        )
      );
      controller.stepSingleTick(players, inputs);
    },
  };
}

const stepped = await ServerPhysicsWorld.create();
const { vertices, indices } = await loadCollisionGeometryFromGlb();
stepped.setArenaTrimesh(vertices, indices);
stepped.world.step();

const copies = await Promise.all([
  ServerPhysicsWorld.createArena(),
  ServerPhysicsWorld.createArena(),
]);
assert.notEqual(copies[0].world, copies[1].world, "Every room has its own arena");
for (const { world } of copies) {
  world.step = () => assert.fail("A room stepped its arena");
}

const reference = populate(stepped);
const rooms = copies.map(populate);
const rng = createShotRng(1);
const yaws = [0, 0, 0, 0];
let travelled = 0;
let highest = 0;
for (let step = 0; step < 3000; step++) {
  if (step % 60 === 0) {
    yaws.forEach((_, i) => (yaws[i] = rng() * 6.2 - 3.1));
  }
  reference.tick(step, yaws);
  stepped.world.step();
  for (const room of rooms) {
    room.tick(step, yaws);
    for (const [id, player] of room.players) {
      const expected = reference.players.get(id)!;
      for (const key of ["positionX", "positionY", "positionZ", "isGrounded"] as const) {
        assert.equal(player[key], expected[key], `${id} ${key} at step ${step}`);
      }
      assert.ok(Math.abs(player.positionX) < 33.5, "Walls hold");
      // Also while crouching: the collider must shrink before the player moves.
      assert.ok(player.positionY >= 0, `${id} sank into the floor at step ${step}`);
      travelled += Math.hypot(player.velocityX, player.velocityZ) / 60;
      highest = Math.max(highest, player.positionY);
    }
  }
}
assert.ok(travelled > 500 && highest > 1, "The players really moved around");

// One room closing must not touch the others.
copies[0].dispose();
rooms[1]!.tick(3000, yaws);
const late = await ServerPhysicsWorld.createArena();
assert.equal(late.world.colliders.len(), 1);
console.log("ALL M8.5 ARENA COPY TESTS PASSED");
