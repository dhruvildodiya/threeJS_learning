// Room codes, invite-only rooms and character choice, against a real server process.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const requireClient = createRequire(path.join(root, "apps/client/package.json"));
const { Client } = await import(requireClient.resolve("@colyseus/sdk"));
const { ROOM_CODE_LENGTH, createRoomCode, parseRoomCode } = await import(
  path.join(root, "packages/shared/dist/index.js")
);

assert.equal(parseRoomCode(" f6g7m "), "F6G7M", "typed codes ignore case and spaces");
assert.equal(
  parseRoomCode("http://localhost:5173/?room=F6G7M#top"),
  "F6G7M",
  "a pasted invite link works as a code"
);
assert.equal(parseRoomCode("  "), "");
for (let i = 0; i < 500; i++) {
  const code = createRoomCode();
  assert.equal(code.length, ROOM_CODE_LENGTH);
  assert.equal(parseRoomCode(code), code, "codes survive being typed back in");
}
console.log("Room codes & links PASSED");

const PORT = 20000 + Math.floor(Math.random() * 20000);
// The real server, with matches short enough to play one here.
const startServer = `
  const { GAME_CONFIG } = await import(${JSON.stringify(path.join(root, "packages/game-config/dist/index.js"))});
  GAME_CONFIG.matchCountdownSeconds = 0.5;
  GAME_CONFIG.matchDurationSeconds = 1;
  await import(${JSON.stringify(path.join(root, "apps/server/dist/index.js"))});
`;
const server = spawn("node", ["--input-type=module", "-e", startServer], {
  env: { ...process.env, PORT: String(PORT) },
});

/** Voting for a rematch counts as being ready, so the next match just starts. */
async function quickMatch(a: any, b: any): Promise<void> {
  const until = async (state: string) => {
    const start = performance.now();
    while (a.state.matchState !== state) {
      assert.ok(performance.now() - start < 9000, `Timed out: ${state}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  a.send("player_ready", { isReady: true });
  b.send("player_ready", { isReady: true });
  await until("FINISHED");
  const firstMatchId = a.state.matchId;
  a.send("rematch_vote", { vote: true });
  b.send("rematch_vote", { vote: true });
  await until("COUNTDOWN");
  await until("IN_PROGRESS");
  assert.equal(a.state.matchId, firstMatchId + 1);
  assert.equal(a.state.matchResultJson, "");
  console.log("Rematch without readying up again PASSED");
}

try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error("Server failed to start")));
  });

  const client = () => new Client(`ws://localhost:${PORT}`);
  const player = (name: string, characterId?: unknown) => ({ name, characterId });
  async function characterOf(room: any): Promise<number> {
    const start = performance.now();
    while (!room.state?.players?.get(room.sessionId)) {
      assert.ok(performance.now() - start < 9000, "Timed out: join");
      await new Promise((r) => setTimeout(r, 20));
    }
    return room.state.players.get(room.sessionId).characterId;
  }

  const host = await client().create("game_room", {
    ...player("Host", 3),
    isPrivate: true,
  });
  assert.equal(host.roomId.length, ROOM_CODE_LENGTH);
  assert.equal(await characterOf(host), 3, "the chosen character is used");

  const stranger = await client().joinOrCreate("game_room", player("Stranger"));
  assert.notEqual(stranger.roomId, host.roomId, "quick play skips private rooms");

  const friend = await client().joinById(host.roomId, player("Friend", 3));
  assert.equal(friend.roomId, host.roomId, "the code opens a private room");
  assert.equal(await characterOf(friend), 0, "a taken character falls back");

  const second = await client().joinOrCreate("game_room", player("Second", 99));
  assert.equal(second.roomId, stranger.roomId, "quick play still pairs strangers");
  assert.equal(await characterOf(second), 1, "an invalid character falls back");
  console.log("Private rooms & characters PASSED");

  await quickMatch(host, friend);
  console.log("ALL M7.8 ROOM TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
