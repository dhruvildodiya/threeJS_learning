// A whole 2v2 on the real server: the host picks the mode, players trade teams,
// friends cannot hurt each other, kills count for the team, and leaving works.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { GameClient } from "../../apps/client/src/network/GameClient.ts";
import { resolveMatchResultHeader } from "../../apps/client/src/players/matchResultsUtils.ts";
import { describeWait } from "../../apps/client/src/components/menus/Lobby.tsx";

const root = path.resolve(import.meta.dirname, "../..");
const PORT = 20000 + Math.floor(Math.random() * 20000);
// A line "room shooter target" puts the two face to face in an open corner.
const startServer = `
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const config = await import(${JSON.stringify(path.join(root, "packages/game-config/dist/index.js"))});
  Object.assign(config.GAME_CONFIG, { matchCountdownSeconds: 0.6, teamScoreLimit: 2, respawnDelaySeconds: 0.3 });
  config.COMBAT_CONFIG.spawnProtectionSeconds = 0;
  await import(${JSON.stringify(path.join(root, "apps/server/dist/index.js"))});
  const require = createRequire(${JSON.stringify(path.join(root, "apps/server/package.json"))});
  const { matchMaker } = await import(pathToFileURL(require.resolve("colyseus")).href);
  process.stdin.on("data", (line) => {
    const [roomId, shooter, target] = String(line).trim().split(" ");
    const room = matchMaker.getLocalRoomById(roomId);
    const at = (x, z) => ({ id: "", x, y: 0.12, z, yaw: Math.PI * 0.75, pitch: 0 });
    room.moveToSpawn(shooter, room.state.players.get(shooter), at(22, -22));
    room.moveToSpawn(target, room.state.players.get(target), at(20, -20));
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
const connect = async (name: string, join: (c: GameClient) => Promise<void>) => {
  const client = new GameClient(`ws://localhost:${PORT}`);
  await join(client);
  await until(`${name} joined`, () => roomOf(client)?.localPlayer != null);
  return client;
};

let shots = 0;
/** The health the target is left with after one aimed shot. */
async function shoot(shooter: GameClient, target: GameClient): Promise<number> {
  const before = placed;
  server.stdin.write(`${roomOf(shooter).roomId} ${me(shooter).sessionId} ${me(target).sessionId}\n`);
  await until("placed", () => placed > before);
  await pause(150); // The next shot has to respect the gun's fire rate.
  shooter.sendWeaponFire({
    shotSequence: shots++, yaw: Math.PI * 0.75, pitch: 0, isNewTriggerPress: true,
  } as never);
  await pause(150);
  return me(target).health;
}
async function kill(shooter: GameClient, target: GameClient): Promise<void> {
  const deaths = me(target).deaths;
  for (let i = 0; i < 12 && me(target).deaths === deaths; i++) {
    await shoot(shooter, target);
  }
  assert.equal(me(target).deaths, deaths + 1, "The opponent goes down");
}

try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error(`Server failed to start ${errors}`)));
  });
  const profile = (name: string) => ({ name, characterId: 0 });

  // --- Lobby ---------------------------------------------------------------
  const a = await connect("A", (c) => c.createPrivateRoom(profile("A")));
  const code = roomOf(a).roomId;
  const friend = (name: string) => connect(name, (c) => c.joinByCode(code, profile(name)));
  const b = await friend("B");
  b.sendGameMode("teams");
  await pause(150);
  assert.equal(roomOf(a).mode, "ffa", "Only the host picks the mode");
  a.sendGameMode("teams");
  await until("teams", () => [a, b].every((x) => roomOf(x).mode === "teams"));
  assert.deepEqual([me(a).team, me(b).team], [1, 2]);
  assert.equal(describeWait(roomOf(a)), "Waiting for 2 more players");
  const c = await friend("C");
  const d = await friend("D");
  const all = [a, b, c, d];
  assert.deepEqual(all.map((x) => me(x).team), [1, 2, 1, 2], "Newcomers even the teams out");

  // B and C trade places; nothing starts while the teams are uneven.
  b.sendTeam(1);
  await until("B moved", () => me(b).team === 1);
  all.forEach((x) => x.sendReadyState(true));
  await until("ready", () => roomOf(a).players.every((p) => p.isReady));
  await pause(200);
  assert.equal(roomOf(a).matchState, "WAITING");
  assert.equal(describeWait(roomOf(a)), "Uneven teams: 3 v 1");
  c.sendTeam(2);
  await until("countdown", () => roomOf(a).matchState === "COUNTDOWN");
  a.sendTeam(2);
  await until("match", () => all.every((x) => roomOf(x).matchState === "IN_PROGRESS"));
  assert.deepEqual(all.map((x) => me(x).team), [1, 1, 2, 2], "No switching after the start");
  for (const x of all) {
    assert.equal(me(x).positionZ < 0, me(x).team === 1, "Teams start on their own side");
  }
  const corners = new Set(all.map((x) => `${Math.sign(me(x).positionX)},${Math.sign(me(x).positionZ)}`));
  assert.equal(corners.size, 4, "Each in their own corner");
  console.log("[PASS] The host picks teams, players trade places, sides are fair");

  // --- Fight ---------------------------------------------------------------
  for (let i = 0; i < 4; i++) {
    assert.equal(await shoot(a, b), 100, "No friendly fire");
  }
  assert.ok((await shoot(a, c)) < 100, "Opponents do get hurt");
  await kill(a, c);
  await until("team score", () => roomOf(d).teamScores[0] === 1);
  assert.deepEqual(roomOf(d).teamScores, [1, 0]);
  await until("C is back", () => me(c).isAlive);
  await kill(b, d);
  await until("finish", () => all.every((x) => roomOf(x).matchResult !== null));
  const result = roomOf(a).matchResult!;
  assert.equal(result.endReason, "SCORE_LIMIT", "Two kills by two players win together");
  assert.deepEqual(result.teamScores, [2, 0]);
  assert.deepEqual(
    all.map((x) => resolveMatchResultHeader(result, me(x).sessionId).title),
    ["VICTORY", "VICTORY", "DEFEAT", "DEFEAT"]
  );
  console.log("[PASS] No friendly fire, kills add up, the whole team wins");

  // --- Rematch and leaving -------------------------------------------------
  all.forEach((x) => x.sendRematchVote(true));
  await until("rematch", () => all.every((x) => roomOf(x).matchState === "IN_PROGRESS"));
  assert.deepEqual(roomOf(a).teamScores, [0, 0]);
  assert.deepEqual(all.map((x) => me(x).team), [1, 1, 2, 2], "Teams stay together");
  await d.disconnect();
  await until("D left", () => roomOf(a).playerCount === 3);
  await pause(150);
  assert.equal(roomOf(a).matchState, "IN_PROGRESS", "2 v 1 goes on");
  const e = await friend("E");
  assert.equal(me(e).team, 2, "A replacement joins the smaller team");
  await kill(c, a); // The losing side is ahead when it gives up.
  await until("score", () => roomOf(a).teamScores[1] === 1);
  await e.disconnect();
  await c.disconnect();
  await until("over", () => roomOf(a).matchResult !== null);
  const walkover = roomOf(a).matchResult!;
  assert.equal(walkover.endReason, "OPPONENTS_LEFT");
  assert.equal(resolveMatchResultHeader(walkover, me(b).sessionId).title, "VICTORY");
  assert.equal(roomOf(a).canRematch, false, "Two players are not enough for 2v2");
  console.log("[PASS] Rematch, a player leaving, a replacement and a walkover");

  // --- Quick play ----------------------------------------------------------
  const quick = (mode?: "ffa" | "teams") =>
    connect("Q", (x) => x.joinOrCreate(profile("Q"), mode));
  const team1 = await quick("teams");
  const solo1 = await quick();
  const team2 = await quick("teams");
  const solo2 = await quick();
  assert.equal(roomOf(team1).roomId, roomOf(team2).roomId);
  assert.equal(roomOf(solo1).roomId, roomOf(solo2).roomId);
  assert.notEqual(roomOf(team1).roomId, roomOf(solo1).roomId);
  assert.deepEqual([roomOf(team2).mode, roomOf(solo2).mode], ["teams", "ffa"]);
  team1.sendGameMode("ffa");
  await pause(150);
  assert.equal(roomOf(team1).mode, "teams", "Quick play rooms keep their mode");
  console.log("[PASS] Quick play keeps both modes apart");
  console.log("ALL M8.9 TEAM TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
