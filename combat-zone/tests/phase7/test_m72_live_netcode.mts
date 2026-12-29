// Real Colyseus clients against a real server process: catches timing bugs unit tests cannot.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const require = createRequire(path.join(root, "apps/client/package.json"));
const { Client } = await import(require.resolve("@colyseus/sdk"));

const PORT = 20000 + Math.floor(Math.random() * 20000);
const server = spawn("node", [path.join(root, "apps/server/dist/index.js")], {
  env: { ...process.env, PORT: String(PORT) },
});
await new Promise<void>((resolve, reject) => {
  server.stdout.on("data", (d) => String(d).includes("Listening") && resolve());
  server.on("exit", () => reject(new Error("Server failed to start")));
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
async function until(check: () => boolean, label: string, timeoutMs = 9000) {
  const start = performance.now();
  while (!check()) {
    assert.ok(performance.now() - start < timeoutMs, `Timed out: ${label}`);
    await sleep(20);
  }
}

type Room = any;
async function join(roomId: string | null, name = "Tester"): Promise<Room> {
  const client = new Client(`ws://localhost:${PORT}`);
  const room: Room = roomId
    ? await client.joinById(roomId, { name })
    : await client.create("game_room", { name });
  room.counts = {};
  for (const type of [
    "weapon_state",
    "weapon_shot",
    "player_damaged",
    "player_eliminated",
    "player_respawned",
    "shot_hit_confirmed",
  ]) {
    room.onMessage(type, () => {
      room.counts[type] = (room.counts[type] ?? 0) + 1;
    });
  }
  await until(() => room.state?.players?.get(room.sessionId), "join");
  return room;
}
const me = (room: Room) => room.state.players.get(room.sessionId);
async function startMatch(): Promise<[Room, Room]> {
  const a = await join(null);
  const b = await join(a.roomId);
  a.send("player_ready", { isReady: true });
  b.send("player_ready", { isReady: true });
  await until(() => a.state.matchState === "IN_PROGRESS", "match start");
  return [a, b];
}
const input = (sequence: number, extra = {}) => ({
  sequence,
  forward: 0,
  right: 0,
  yaw: 0,
  pitch: 0,
  isSprinting: false,
  isCrouching: false,
  jump: false,
  ...extra,
});

async function fireRate(jitterMs: number) {
  const [a, b] = await startMatch();
  await sleep(100);
  a.counts.weapon_state = 0;
  const start = performance.now() + 20;
  let previous = 0;
  await Promise.all(
    Array.from({ length: 28 }, (_, i) => {
      const at = Math.max(previous, i * 100 + Math.random() * jitterMs);
      previous = at;
      return sleep(start + at - performance.now()).then(() =>
        a.send("weapon_fire", {
          shotSequence: i,
          yaw: 0,
          pitch: 0,
          isNewTriggerPress: i === 0,
        })
      );
    })
  );
  await sleep(200);
  console.log(`   ${jitterMs} ms jitter: ${a.counts.weapon_state}/28 shots`);
  assert.ok(a.counts.weapon_state >= 27, `Dropped shots at ${jitterMs} ms jitter`);
  await Promise.all([a.leave(), b.leave()]);
}

async function fireRateCap() {
  const [a, b] = await startMatch();
  await sleep(100);
  a.counts.weapon_state = 0;
  const start = performance.now();
  for (let i = 0; performance.now() - start < 1500; i++) {
    a.send("weapon_fire", {
      shotSequence: i,
      yaw: 0,
      pitch: 0,
      isNewTriggerPress: false,
    });
    await sleep(34);
  }
  await sleep(200);
  assert.ok(a.counts.weapon_state <= 17, `Rate hack: ${a.counts.weapon_state}`);
  await Promise.all([a.leave(), b.leave()]);
}

async function movement() {
  const [a, b] = await startMatch();
  let seq = 0;
  const pos = () => ({ x: me(a).positionX, z: me(a).positionZ });
  const moved = (from: { x: number; z: number }) =>
    Math.hypot(pos().x - from.x, pos().z - from.z);
  const run = { forward: 1, yaw: me(a).yaw };

  // Silence must stop the player
  let from = pos();
  a.send("movement_input", input(seq++, run));
  await sleep(1200);
  assert.ok(moved(from) < 0.3, `Ran on while silent: ${moved(from)}`);

  // Tapped jumps survive even when press and release share a tick
  let jumps = 0;
  for (let i = 0; i < 6; i++) {
    const y = me(a).positionY;
    a.send("movement_input", input(seq++, { jump: true }));
    let peak = y;
    for (let k = 0; k < 42; k++) {
      a.send("movement_input", input(seq++));
      await sleep(17);
      peak = Math.max(peak, me(a).positionY);
    }
    if (peak > y + 0.2) jumps++;
    await sleep(150);
  }
  assert.equal(jumps, 6, `Lost jumps: ${jumps}/6`);

  // Sending inputs faster than real time gives no speed advantage
  from = pos();
  const start = performance.now();
  while (performance.now() - start < 1000) {
    for (let k = 0; k < 4; k++) a.send("movement_input", input(seq++, run));
    await sleep(15);
  }
  await sleep(100);
  assert.ok(moved(from) < 7, `Speed hack: ${moved(from)} m in ~1.1 s at 5 m/s`);

  // Opponent leaving ends the match for whoever stayed
  await b.leave();
  await until(() => a.state.matchState === "FINISHED", "walkover");
  const result = JSON.parse(a.state.matchResultJson);
  assert.equal(result.endReason, "OPPONENTS_LEFT");
  assert.deepEqual(result.winnerIds, [a.sessionId]);
  await until(() => a.state.matchState === "WAITING", "lobby return", 12_000);
  await a.leave();
}

async function joining() {
  const a = await join(null, "Neo");
  const b = await join(a.roomId, "neo");
  await b.leave();
  const others: any[] = [];
  for (const name of ["neo", "<Trinity>", ""]) {
    others.push(await join(a.roomId, name));
  }
  await until(() => a.state.players.size === 4, "four players");
  const players: any[] = [...a.state.players.values()];
  const unique = (values: unknown[]) => new Set(values).size;
  assert.equal(
    unique(players.map((p) => `${Math.round(p.positionX)},${Math.round(p.positionZ)}`)),
    4,
    "Spawns must not overlap"
  );
  assert.deepEqual(
    players.map((p) => p.name),
    ["Neo", "neo 2", "Trinity", "Rookie"]
  );
  assert.equal(unique(players.map((p) => p.characterId)), 4);
  await Promise.all([a, ...others].map((r) => r.leave()));
}

async function reconnecting() {
  const [a, b] = await startMatch();
  // SDK only auto-reconnects rooms that have been open for a few seconds.
  let reconnected = false;
  b.onReconnect(() => (reconnected = true));
  await sleep(1000);
  b.connection.close(4010, "simulated drop");
  await sleep(300);
  assert.equal(a.state.players.size, 2, "Slot must be held");
  assert.equal(a.state.matchState, "IN_PROGRESS");
  await until(() => reconnected, "reconnect", 12_000);
  assert.equal(a.state.matchState, "IN_PROGRESS");
  await Promise.all([a.leave(), b.leave()]);
}

try {
  const checks = {
    "Fire rate without jitter": fireRate(0),
    "Fire rate, 30 ms jitter": fireRate(30),
    "Fire rate cap": fireRateCap(),
    "Movement, jumps, speed & walkover": movement(),
    "Names, spawns & characters": joining(),
    Reconnection: reconnecting(),
  };
  const results = await Promise.allSettled(Object.values(checks));
  let failures = 0;
  Object.keys(checks).forEach((name, i) => {
    const result = results[i];
    console.log(`${name} ${result.status === "fulfilled" ? "PASSED" : "FAILED"}`);
    if (result.status === "rejected") {
      failures++;
      console.error(result.reason);
    }
  });
  assert.equal(failures, 0);
  console.log("ALL M7.2 LIVE NETCODE TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
