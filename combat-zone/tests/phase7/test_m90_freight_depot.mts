// The second arena: every start is fair and hidden from the others, every place
// can be reached, bots find their way, and rooms really play where they say.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ARENAS, ARENA_IDS, createShotRng, type ArenaId } from "../../packages/game-config/dist/index.js";
import { ArenaIdSchema } from "../../packages/shared/dist/index.js";
import { GameClient } from "../../apps/client/src/network/GameClient.ts";
import { PhysicsWorld } from "../../apps/client/src/physics/PhysicsWorld.js";
import { ArenaPaths } from "../../apps/client/src/practice/ArenaPaths.js";
import { BotMatch } from "../../apps/client/src/practice/BotMatch.js";
import { ARENA_TARGETS } from "../../apps/client/src/targets/TrainingTargetManager.js";
import {
  loadCollisionGeometryFromGlb,
  resolveArenaGlbPath,
} from "../../apps/server/dist/physics/GlbCollisionLoader.js";

const root = path.resolve(import.meta.dirname, "../..");
const depot = ARENAS.freight_depot;
const SEED = 11;
assert.deepEqual([...ArenaIdSchema.options], [...ARENA_IDS], "Both lists name the same arenas");

// --- The place itself -----------------------------------------------------
{
  const { vertices, indices } = await loadCollisionGeometryFromGlb(
    resolveArenaGlbPath(depot.modelFile)
  );
  const world = await PhysicsWorld.create();
  const { rapier } = world;
  world.world.createCollider(rapier.ColliderDesc.trimesh(vertices, indices));
  world.world.step();
  const layout = JSON.parse(
    await readFile(path.join(root, "tools/blender/freight_depot_layout.json"), "utf8")
  );
  assert.deepEqual(
    depot.spawns.map(({ x, z }) => [z, -x]),
    layout.starts,
    "The game and the model agree on the starts"
  );

  const blocked = (a: { x: number; z: number }, b: { x: number; z: number }) => {
    const far = Math.hypot(b.x - a.x, b.z - a.z);
    const direction = { x: (b.x - a.x) / far, y: 0, z: (b.z - a.z) / far };
    return world.world.castRay(new rapier.Ray({ ...a, y: 1.6 }, direction), far, true) !== null;
  };
  for (const from of depot.spawns) {
    const down = world.world.castRay(
      new rapier.Ray({ x: from.x, y: 2, z: from.z }, { x: 0, y: -1, z: 0 }), 5, true
    );
    assert.ok(Math.abs((down?.timeOfImpact ?? 0) - 2) < 0.01, `${from.id} is on the floor`);
    for (const to of depot.spawns) {
      assert.ok(from === to || blocked(from, to), `${from.id} cannot see ${to.id}`);
    }
  }

  const paths = new ArenaPaths(world, depot.spawns);
  const points = paths.getPoints();
  assert.ok(points.length > 1500, `only ${points.length} places to walk`);
  const first = points[0]!;
  for (const to of points) {
    assert.deepEqual(paths.findPath(first, to).at(-1), to, "Every place can be reached");
  }
  const deck = points.filter(({ y }) => Math.abs(y - 1.5) < 0.1);
  assert.ok(deck.some(({ z }) => z < -2) && deck.some(({ z }) => z > 2), "The deck can be reached");
  const walk = (from: number, to: number) => {
    const route = paths.findPath(depot.spawns[from]!, depot.spawns[to]!);
    return route.slice(1).reduce(
      (sum, p, i) => sum + Math.hypot(p.x - route[i]!.x, p.z - route[i]!.z), 0
    );
  };
  // 0 and 2 are team 1's corners, 3 and 1 those opposite them.
  assert.ok(Math.abs(walk(0, 2) - walk(3, 1)) < 2.5, "Both teams are as far apart");
  for (const { position: [x, y, z], id } of ARENA_TARGETS.freight_depot) {
    assert.ok(
      points.some((p) => Math.hypot(p.x - x, p.z - z) < 1 && Math.abs(p.y - y) < 0.3),
      `${id} stands in the open`
    );
  }

  // First nobody is there and the bots roam; then the player stands still at a
  // start and they have to come and look.
  const shots: unknown[] = [];
  const match = new BotMatch(
    world, paths, "hard",
    { onShot: (shot) => shots.push(shot), onPlayerHit: () => {} },
    depot.spawns[0]!,
    createShotRng(SEED)
  );
  const visited = new Set<string>();
  const target = world.world.createCollider(rapier.ColliderDesc.capsule(0.5, 0.4).setTranslation(depot.spawns[0]!.x, 1, depot.spawns[0]!.z));
  const roamTicks = 60 * 45;
  for (let i = 0; i < roamTicks * 2; i++) {
    match.step(1 / 60, depot.spawns[0]!, i < roamTicks ? null : {
      feet: depot.spawns[0]!, top: { ...depot.spawns[0]!, y: 1.8 } as never,
      isCrouching: false, colliderHandle: target.handle,
    });
    world.world.step();
    for (const bot of match.getSnapshots()) {
      assert.ok(bot.positionY > -0.05, "Bots stay above the floor");
      if (i < roamTicks) {
        visited.add(`${Math.round(bot.positionX / 5)},${Math.round(bot.positionZ / 5)}`);
      }
    }
  }
  assert.ok(visited.size > 45, `bots only saw ${visited.size} parts of the arena`);
  assert.ok(shots.length > 10, `Bots find the player, ${shots.length} shots`);
  world.dispose();
  console.log(`[PASS] ${points.length} places all connected, starts hidden and even, bots at home`);
}

// --- Rooms ----------------------------------------------------------------
const PORT = 20000 + Math.floor(Math.random() * 20000);
const server = spawn("node", [path.join(root, "apps/server/dist/index.js")], {
  env: { ...process.env, PORT: String(PORT) },
});
try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error("Server failed to start")));
  });
  const connect = async (join: (c: GameClient) => Promise<void>) => {
    const client = new GameClient(`ws://localhost:${PORT}`);
    await join(client);
    const start = performance.now();
    while (!client.getSnapshot().room?.localPlayer) {
      assert.ok(performance.now() - start < 12000, "Timed out joining");
      await new Promise((r) => setTimeout(r, 10));
    }
    return client.getSnapshot().room!;
  };
  const profile = { name: "P", characterId: 0 };
  const startsIn = (room: Awaited<ReturnType<typeof connect>>, arena: ArenaId) =>
    ARENAS[arena].spawns.some(
      ({ x, z }) =>
        Math.hypot(room.localPlayer!.positionX - x, room.localPlayer!.positionZ - z) < 0.1
    );

  const host = await connect((c) => c.createPrivateRoom(profile, "freight_depot"));
  const guest = await connect((c) => c.joinByCode(host.roomId, profile));
  assert.deepEqual([host.arena, guest.arena], ["freight_depot", "freight_depot"]);
  assert.ok(startsIn(host, "freight_depot") && startsIn(guest, "freight_depot"));
  const usual = await connect((c) => c.createPrivateRoom(profile));
  assert.ok(usual.arena === "neon_outpost" && startsIn(usual, "neon_outpost"));
  const unknown = await connect((c) => c.createPrivateRoom(profile, "moon" as never));
  assert.equal(unknown.arena, "neon_outpost", "Unknown arenas fall back");
  console.log("[PASS] Rooms open in the chosen arena and guests follow");
  console.log("ALL M9.0 FREIGHT DEPOT TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
