// Changing the map of an open room: only the host may, everyone moves along and
// readies up again, walls and bullets follow, and quick play takes turns.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { GameClient } from "../../apps/client/src/network/GameClient.ts";
import { parseSettings } from "../../apps/client/src/settings.ts";
import { ARENAS, type ArenaId } from "../../packages/game-config/dist/index.js";

const root = path.resolve(import.meta.dirname, "../..");
const PORT = 20000 + Math.floor(Math.random() * 20000);
// A line "room player x z player x z" puts two players down.
const startServer = `
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const config = await import(${JSON.stringify(path.join(root, "packages/game-config/dist/index.js"))});
  Object.assign(config.GAME_CONFIG, { matchCountdownSeconds: 0.6, killsToWin: 1 });
  Object.assign(config.COMBAT_CONFIG, { spawnProtectionSeconds: 0, lobbyReturnSeconds: 4, lobbyReturnAloneSeconds: 4 });
  await import(${JSON.stringify(path.join(root, "apps/server/dist/index.js"))});
  const require = createRequire(${JSON.stringify(path.join(root, "apps/server/package.json"))});
  const { matchMaker } = await import(pathToFileURL(require.resolve("colyseus")).href);
  process.stdin.on("data", (line) => {
    const [roomId, ...places] = String(line).trim().split(" ");
    const room = matchMaker.getLocalRoomById(roomId);
    for (let i = 0; i < places.length; i += 3) {
      const [id, x, z] = places.slice(i, i + 3);
      room.moveToSpawn(id, room.state.players.get(id), { id: "", x: +x, y: 0.12, z: +z, yaw: 0, pitch: 0 });
    }
    room.lagCompensator.clear();
    console.log("PLACED");
  });
`;
const server = spawn("node", ["--input-type=module", "-e", startServer], {
  env: { ...process.env, PORT: String(PORT) },
});
let errors = "";
let placed = 0;
server.stderr.on("data", (d) => (errors += d));
server.stdout.on("data", (d) => (placed += String(d).split("PLACED").length - 1));

async function until(what: string, isDone: () => boolean): Promise<void> {
  const start = performance.now();
  while (!isDone()) {
    assert.ok(performance.now() - start < 12000, `Timed out: ${what}\n${errors}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const roomOf = (client: GameClient) => client.getSnapshot().room!;
const me = (client: GameClient) => roomOf(client).localPlayer!;
const connect = async (name: string, join: (c: GameClient, p: { name: string; characterId: number }) => Promise<void>) => {
  const client = new GameClient(`ws://localhost:${PORT}`);
  await join(client, { name, characterId: 0 });
  await until(`${name} joined`, () => roomOf(client)?.localPlayer != null);
  return client;
};
const allIn = (arena: ArenaId, ...clients: GameClient[]) =>
  until(`everyone in ${arena}`, () => clients.every((c) => roomOf(c).arena === arena));
/** Everyone has a corner of their own on the map the room is on. */
function assertOnOwnCorners(...clients: GameClient[]): void {
  const corners = clients.map((c) => {
    const { positionX: x, positionZ: z } = me(c);
    return ARENAS[roomOf(c).arena!].spawns.findIndex((s) => Math.hypot(s.x - x, s.z - z) < 0.1);
  });
  assert.ok(!corners.includes(-1) && new Set(corners).size === clients.length, `corners ${corners}`);
}
let shots = 0;
async function shoot(shooter: GameClient, target: GameClient, from: [number, number], to: [number, number]) {
  const before = placed;
  server.stdin.write([roomOf(shooter).roomId, me(shooter).sessionId, ...from, me(target).sessionId, ...to].join(" ") + "\n");
  await until("placed", () => placed > before);
  await pause(150);
  shooter.sendWeaponFire({
    shotSequence: shots++, yaw: Math.atan2(from[0] - to[0], from[1] - to[1]), pitch: 0, isNewTriggerPress: true,
  } as never);
  await pause(150);
  return me(target).health;
}
const readyUp = async (...clients: GameClient[]) => {
  clients.forEach((c) => c.sendReadyState(true));
  await until("match on", () => clients.every((c) => roomOf(c).matchState === "IN_PROGRESS"));
};
// In the depot: a start, the open floor beside it, and the far side of its screen.
const START: [number, number] = [17.7, -25];
const BESIDE: [number, number] = [15.7, -25];
const BEHIND: [number, number] = [17.7, -20.5];

try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error(`Server failed to start ${errors}`)));
  });

  // --- Friends: the host picks ----------------------------------------------
  const a = await connect("A", (c, p) => c.createPrivateRoom(p));
  const code = roomOf(a).roomId;
  const b = await connect("B", (c, p) => c.joinByCode(code, p));
  const d = await connect("D", (c, p) => c.joinByCode(code, p));
  b.sendReadyState(true);
  await until("B ready", () => me(b).isReady);
  b.sendArena("freight_depot");
  a.sendArena("moon" as never);
  await pause(300);
  assert.equal(roomOf(a).arena, "neon_outpost", "Guests and unknown maps change nothing");
  assert.ok(me(b).isReady);

  a.sendArena("freight_depot");
  await allIn("freight_depot", a, b, d);
  assert.ok(!me(b).isReady, "Everyone readies up again on the new map");
  assertOnOwnCorners(a, b, d);

  // Changing one's mind quickly ends on the last choice.
  for (const arena of ["neon_outpost", "freight_depot", "neon_outpost", "freight_depot", "neon_outpost"] as const) {
    a.sendArena(arena);
  }
  await allIn("neon_outpost", a, b, d);
  await pause(300);
  assert.equal(roomOf(a).arena, "neon_outpost");
  a.sendArena("freight_depot");
  const late = await connect("L", (c, p) => c.joinByCode(code, p)); // Joins as it changes.
  await allIn("freight_depot", a, b, d, late);
  await d.disconnect();
  await until("D left", () => roomOf(a).playerCount === 3);
  assertOnOwnCorners(a, b, late);

  await readyUp(a, b, late);
  a.sendArena("neon_outpost");
  assert.equal(await shoot(a, b, START, BEHIND), 100, "The new map's walls stop bullets");
  assert.ok((await shoot(a, b, START, BESIDE)) < 100, "Bullets hit players on the new map");
  const from = me(b).positionX;
  for (let sequence = 0; sequence < 30; sequence++) {
    b.sendMovementInput({
      sequence, forward: 1, right: 0, yaw: Math.PI / 2, pitch: 0,
      isSprinting: false, isCrouching: false, jump: false,
    } as never);
    await pause(16);
  }
  await until("B walks", () => from - me(b).positionX > 1.5);
  assert.equal(roomOf(a).arena, "freight_depot", "No map change during a match");
  console.log("[PASS] The host moves a whole room to another map, in and around matches");

  // --- Quick play: one queue, and maps take turns ----------------------------
  const quick = (name: string, arena: ArenaId) => connect(name, (c, p) => c.joinOrCreate(p, "ffa", arena));
  const x = await quick("X", "neon_outpost");
  const y = await quick("Y", "freight_depot");
  assert.equal(roomOf(x).roomId, roomOf(y).roomId, "One queue, whatever the map");
  x.sendArena("freight_depot");
  await pause(200);
  assert.equal(roomOf(x).arena, "neon_outpost", "Nobody picks for strangers");
  for (const next of ["freight_depot", "neon_outpost"] as const) {
    const previous = roomOf(x).arena;
    await readyUp(x, y);
    const z = await quick("Z", "neon_outpost");
    assert.equal(roomOf(z).arena, previous);
    await Promise.all([y.disconnect(), z.disconnect()]);
    await until("over", () => roomOf(x).matchState === "FINISHED");
    assert.equal(roomOf(x).arena, previous, "The last kill is seen where it happened");
    await allIn(next, x);
    assert.equal(roomOf(x).matchState, "FINISHED", "The next map loads behind the results");
    await until("lobby", () => roomOf(x).matchState === "WAITING");
    await y.joinOrCreate({ name: "Y", characterId: 1 }, "ffa", "neon_outpost");
    await until("Y is back", () => roomOf(y)?.localPlayer != null && roomOf(x).playerCount === 2);
    assert.equal(roomOf(y).arena, next);
    assertOnOwnCorners(x, y);
  }
  console.log("[PASS] Quick play shares one queue and the maps take turns");

  // --- Practice remembers ------------------------------------------------------
  assert.equal(parseSettings({ practice: { hasBots: true } }).practice.arena, "neon_outpost");
  assert.equal(parseSettings({ practice: { arena: "freight_depot" } }).practice.arena, "freight_depot");
  assert.equal(parseSettings({ practice: { arena: "moon" } }).practice.arena, "neon_outpost");
  assert.ok(!/error/i.test(errors), errors);
  console.log("ALL M9.2 MAP CHOICE TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
