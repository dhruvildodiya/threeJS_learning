// Four real players in one room: everyone starts, respawns and rematches in a
// corner of their own, and a fifth player gets another room.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { ARENA_SPAWN_POINTS } from "../../packages/game-config/dist/index.js";

const root = path.resolve(import.meta.dirname, "../..");
const requireClient = createRequire(path.join(root, "apps/client/package.json"));
const { Client } = await import(requireClient.resolve("@colyseus/sdk"));

const PORT = 20000 + Math.floor(Math.random() * 20000);
const COUNTS = [1, 2, 3, 4];
// The real server; a line with a number makes that many players die at once.
const startServer = `
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const { GAME_CONFIG } = await import(${JSON.stringify(path.join(root, "packages/game-config/dist/index.js"))});
  GAME_CONFIG.matchCountdownSeconds = 0.5;
  GAME_CONFIG.matchDurationSeconds = 6;
  await import(${JSON.stringify(path.join(root, "apps/server/dist/index.js"))});
  const require = createRequire(${JSON.stringify(path.join(root, "apps/server/package.json"))});
  const { matchMaker } = await import(pathToFileURL(require.resolve("colyseus")).href);
  process.stdin.on("data", (line) => {
    const [roomId, count] = String(line).trim().split(" ");
    const room = matchMaker.getLocalRoomById(roomId);
    for (const [id, player] of [...room.state.players].slice(0, Number(count))) {
      player.isAlive = false;
      player.health = 0;
      room.respawnManager.scheduleRespawn(id, 0.2);
    }
  });
`;
const server = spawn("node", ["--input-type=module", "-e", startServer], {
  env: { ...process.env, PORT: String(PORT) },
});
let errors = "";
server.stderr.on("data", (d) => (errors += d));

async function until(what: string, isDone: () => boolean): Promise<void> {
  const start = performance.now();
  while (!isDone()) {
    assert.ok(performance.now() - start < 12000, `Timed out: ${what}\n${errors}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

function cornersOf(room: any): string[] {
  return [...room.state.players.values()].map((player: any) => {
    const corner = ARENA_SPAWN_POINTS.find(
      ({ x, z }) => Math.hypot(player.positionX - x, player.positionZ - z) < 1
    );
    assert.ok(corner, `${player.name} is not in a corner`);
    return corner.id;
  });
}

function assertOwnCorners(room: any, when: string): void {
  assert.equal(new Set(cornersOf(room)).size, 4, `${when}: ${cornersOf(room)}`);
}

try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error(`Server failed to start ${errors}`)));
  });
  const join = async (name: string) => {
    const client = new Client(`ws://localhost:${PORT}`);
    const room: any = await client.joinOrCreate("game_room", { name });
    room.onMessage("*", () => {});
    return room;
  };

  const rooms: any[] = [];
  for (const name of ["One", "Two", "Three", "Four"]) {
    rooms.push(await join(name));
  }
  const [first] = rooms;
  assert.ok(rooms.every(({ roomId }) => roomId === first.roomId));
  await until("everyone joined", () => first.state.players?.size === 4);
  assertOwnCorners(first, "joining");

  const fifth = await join("Five");
  assert.notEqual(fifth.roomId, first.roomId, "a full room takes nobody else");
  await fifth.leave();

  // Someone else can take the place of a player who left the lobby.
  await rooms.pop().leave();
  await until("one left", () => first.state.players.size === 3);
  rooms.push(await join("Replacement"));
  await until("replaced", () => first.state.players.size === 4);
  assertOwnCorners(first, "taking a free place");
  console.log("[PASS] Four players share a room, each in their own corner");

  rooms.forEach((room) => room.send("player_ready", { isReady: true }));
  await until("match", () => first.state.matchState === "IN_PROGRESS");
  assertOwnCorners(first, "match start");

  for (const count of COUNTS) {
    server.stdin.write(`${first.roomId} ${count}\n`);
    const players = () => [...first.state.players.values()] as any[];
    await until("deaths", () => players().filter((p) => !p.isAlive).length === count);
    await until("respawns", () => players().every((p) => p.isAlive));
    assertOwnCorners(first, `${count} respawning together`);
    assert.ok(players().every((p) => p.health === 100));
  }
  console.log("[PASS] One to four players respawning at once never share a corner");

  await until("finish", () => first.state.matchState === "FINISHED");
  rooms.forEach((room) => room.send("rematch_vote", { vote: true }));
  await until("rematch", () => first.state.matchState === "IN_PROGRESS");
  assertOwnCorners(first, "rematch");
  assert.ok([...first.state.players.values()].every((p: any) => p.score === 0));
  console.log("[PASS] The rematch starts with everyone in their own corner");
  console.log("Milestone 87 full room PASSED.");
} finally {
  server.kill();
}
process.exit(0);
