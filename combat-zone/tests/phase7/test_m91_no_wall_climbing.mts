// Tapping jump against a wall must not lift anyone up it, on any arena, while
// every honest jump, ramp and edge keeps working, on the server and the client.
import assert from "node:assert/strict";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { ARENAS, ARENA_IDS } from "../../packages/game-config/dist/index.js";
import { PhysicsWorld } from "../../apps/client/src/physics/PhysicsWorld.ts";
import { FirstPersonCamera } from "../../apps/client/src/player/FirstPersonCamera.ts";
import { PlayerController } from "../../apps/client/src/player/PlayerController.ts";
import {
  loadCollisionGeometryFromGlb,
  resolveArenaGlbPath,
} from "../../apps/server/dist/physics/GlbCollisionLoader.js";
import { PlayerInputBuffer } from "../../apps/server/dist/physics/PlayerInputBuffer.js";
import { ServerMovementController } from "../../apps/server/dist/physics/ServerMovementController.js";
import { ServerPhysicsWorld } from "../../apps/server/dist/physics/ServerPhysicsWorld.js";
import { ServerPlayerPhysics } from "../../apps/server/dist/physics/ServerPlayerPhysics.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";

const DT = 1 / 60;
/** A jump and the step up at its top; nothing higher without a place to stand. */
const REACH = 1.45;

for (const id of ARENA_IDS) {
  const { spawns, modelFile } = ARENAS[id];
  const arena = await ServerPhysicsWorld.createArena(id);
  const physics = new ServerPlayerPhysics(arena);
  const movement = new ServerMovementController(arena, physics);
  const inputs = new PlayerInputBuffer();
  const state = new PlayerState();
  state.isAlive = true;
  const players = new Map([["p", state]]);
  physics.createPlayer("p", spawns[0]!);

  const { vertices, indices } = await loadCollisionGeometryFromGlb(resolveArenaGlbPath(modelFile));
  const local = await PhysicsWorld.create();
  local.world.createCollider(local.rapier.ColliderDesc.trimesh(vertices, indices));
  local.world.step();
  const player = new PlayerController(local, new FirstPersonCamera(new THREE.PerspectiveCamera()));
  /** Looks straight down all over the feet, so that no corner is missed. */
  const standsOnSomething = () => {
    for (let i = 0; i < 400; i++) {
      const r = 0.32 * Math.sqrt(i / 400);
      const a = i * 2.39996;
      const hit = local.world.castRay(
        new local.rapier.Ray(
          { x: state.positionX + Math.cos(a) * r, y: state.positionY + 0.35, z: state.positionZ + Math.sin(a) * r },
          { x: 0, y: -1, z: 0 }
        ),
        0.6, true, local.rapier.QueryFilterFlags.EXCLUDE_KINEMATIC
      );
      if (hit) return true;
    }
    return false;
  };

  let jumps = 0;
  let apart = 0;
  let floating = 0;
  let sequence = 0;
  for (const spawn of spawns) {
    for (let turn = 0; turn < 16; turn++) {
      const yaw = ((turn - 8) * Math.PI) / 8 + 0.03;
      physics.respawnPlayer("p", spawn);
      movement.resetPlayer("p", yaw, 0);
      const feet = physics.getFeetPosition(physics.getPlayer("p")!);
      player.setAuthoritativeState({
        positionX: feet.x, positionY: feet.y, positionZ: feet.z,
        velocityY: 0, isCrouching: false, isGrounded: false, wasJumpPressed: false,
      });
      // The last thing stood on, and so what the next jump starts from.
      let stoodAt = 0;
      for (let tick = 0; tick < 240; tick++) {
        const input = {
          sequence: sequence++, forward: 1, right: 0, yaw, pitch: 0,
          isSprinting: turn % 2 === 0, isCrouching: false, jump: tick % 2 === 0, peek: 0,
        };
        assert.ok(inputs.handleInput("p", input, sequence * 17).accepted);
        movement.stepSingleTick(players as never, inputs, DT);
        player.replayStep(DT, input);
        const mine = player.getSimulationState();
        apart = Math.max(apart, Math.hypot(
          mine.feetX - state.positionX, mine.feetY - state.positionY, mine.feetZ - state.positionZ
        ));
        if (state.velocityY > 4.5) jumps++;
        if (state.isGrounded) {
          if (!standsOnSomething()) floating++;
          stoodAt = state.positionY;
        }
        assert.ok(
          state.positionY < stoodAt + REACH,
          `${id}: ${spawn.id} going ${turn} got to ${state.positionY.toFixed(2)} m from ${stoodAt.toFixed(2)} m`
        );
      }
    }
  }
  assert.equal(floating, 0, `${id}: nobody stands on air`);
  assert.ok(jumps > 300, `${id}: jumping still works, only ${jumps}`);
  assert.ok(apart < 0.01, `${id}: client and server agree, ${apart} m apart`);
  console.log(`[PASS] ${id}: ${jumps} jumping ticks, nobody climbs a wall`);
}
console.log("ALL M9.1 WALL CLIMBING TESTS PASSED");
process.exit(0);
