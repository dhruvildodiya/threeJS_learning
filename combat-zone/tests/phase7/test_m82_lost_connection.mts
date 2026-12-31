// Lost connections with the game's own client: places are held, and players
// are told what happened when a room is really gone.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import {
  GameClient,
  type GameClientSnapshot,
} from "../../apps/client/src/network/GameClient.ts";

console.info = () => {};
console.warn = () => {};

const root = path.resolve(import.meta.dirname, "../..");
const dist = (file: string) => JSON.stringify(path.join(root, file));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const servers = new Set<ChildProcess>();
let nextPort = 41000 + Math.floor(Math.random() * 8000);

async function startServer(port: number, windowSeconds = 15): Promise<ChildProcess> {
  const code = `
    const { COMBAT_CONFIG, GAME_CONFIG } = await import(${dist("packages/game-config/dist/index.js")});
    COMBAT_CONFIG.reconnectWindowSeconds = ${windowSeconds};
    GAME_CONFIG.matchCountdownSeconds = 1.5;
    await import(${dist("apps/server/dist/index.js")});
  `;
  const server = spawn("node", ["--input-type=module", "-e", code], {
    env: { ...process.env, PORT: String(port) },
  });
  servers.add(server);
  await new Promise<void>((resolve, reject) => {
    server.stdout!.on("data", (d) => String(d).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error("Server failed to start")));
  });
  return server;
}

async function until(check: () => unknown, what: string, ms = 9000): Promise<void> {
  const start = performance.now();
  while (!check()) {
    assert.ok(performance.now() - start < ms, `Timed out: ${what}`);
    await sleep(10);
  }
}

/** Two friends in a private room, plus everything the first one was shown. */
async function lobby(port: number) {
  const make = () => new GameClient(`ws://localhost:${port}`);
  const [host, friend] = [make(), make()];
  await host.createPrivateRoom({ name: "Host", characterId: 0 });
  const code = host.getSnapshot().room!.roomId;
  await friend.joinByCode(code, { name: "Friend", characterId: 1 });
  await until(() => host.getSnapshot().room?.playerCount === 2, "both in the lobby");
  const history: GameClientSnapshot[] = [];
  host.subscribe((snapshot) => history.push(snapshot));
  return { host, friend, code, history };
}

const state = (client: GameClient) => client.getSnapshot().room?.matchState;
/** The way a phone loses its connection: no goodbye. */
const drop = (client: GameClient, retryAfterMs = 700) => {
  const { room } = client as any;
  room.reconnection.minDelay = retryAfterMs;
  room.connection.close(4010, "simulated drop");
};
const friendAsSeenBy = (client: GameClient) =>
  client.getSnapshot().room!.players.find((p) => p.name === "Friend");

async function lobbyDrop() {
  const port = nextPort++;
  await startServer(port);
  const { host, friend } = await lobby(port);
  friend.sendReadyState(true);
  await until(() => friendAsSeenBy(host)?.isReady, "friend ready");
  const id = friend.getSnapshot().sessionId;

  // Right after joining, which is when hosts leave to share the link
  drop(friend);
  await until(() => friendAsSeenBy(host)?.isConnected === false, "shown as away");
  assert.equal(host.getSnapshot().room!.playerCount, 2, "The place is held");
  host.sendReadyState(true);
  await sleep(300);
  assert.equal(state(host), "WAITING", "No start without the missing player");
  await until(() => friendAsSeenBy(host)?.isConnected, "friend back");
  assert.equal(friend.getSnapshot().sessionId, id, "Same place");
  await until(() => state(host) === "COUNTDOWN", "starts by itself, still ready");

  // A drop during the countdown stops it, and it starts again afterwards
  drop(friend);
  await until(() => state(host) === "WAITING", "countdown stopped");
  await until(() => state(host) === "IN_PROGRESS", "match after all");
  await Promise.all([host.disconnect(), friend.disconnect()]);
}

async function hostAlone() {
  const port = nextPort++;
  await startServer(port);
  const host = new GameClient(`ws://localhost:${port}`);
  await host.createPrivateRoom({ name: "Host", characterId: 0 });
  const code = host.getSnapshot().room!.roomId;
  drop(host, 1200);
  await until(() => host.getSnapshot().isReconnecting, "dropped");
  await until(() => !host.getSnapshot().isReconnecting, "reconnected");
  assert.equal(host.getSnapshot().room?.roomId, code, "An empty room waits for its host");

  // Closing the page frees the place at once
  const friend = new GameClient(`ws://localhost:${port}`);
  await friend.joinByCode(code, { name: "Friend", characterId: 1 });
  await until(() => host.getSnapshot().room?.playerCount === 2, "friend in");
  friend.leaveBeforeUnload();
  await until(() => host.getSnapshot().room?.playerCount === 1, "place freed", 1500);
  await host.disconnect();
}

async function awayTooLong() {
  const port = nextPort++;
  await startServer(port, 0.5);
  const { host, friend, code } = await lobby(port);
  drop(friend, 2000);
  await until(() => host.getSnapshot().room?.playerCount === 1, "place given up");
  await until(() => friend.getSnapshot().error, "told why");
  assert.match(friend.getSnapshot().error!, /disconnected for too long/);
  assert.equal(friend.getSnapshot().isReconnecting, false);
  await friend.joinByCode(code, { name: "Friend", characterId: 1 });
  await until(() => host.getSnapshot().room?.playerCount === 2, "joined again");
  await Promise.all([host.disconnect(), friend.disconnect()]);
}

async function restart(signal: "SIGKILL" | "SIGTERM") {
  const port = nextPort++;
  const server = await startServer(port);
  const { host, friend, history } = await lobby(port);
  history.length = 0;
  server.kill(signal);
  await new Promise((r) => server.once("exit", r));
  if (signal === "SIGKILL") {
    // Long enough for retries to fail while nothing answers
    await sleep(1500);
    assert.equal(host.getSnapshot().isReconnecting, true);
  }
  await startServer(port);
  await until(() => host.getSnapshot().error, "told why", 12_000);
  assert.match(host.getSnapshot().error!, /server restarted/);
  assert.equal(host.getSnapshot().isReconnecting, false);
  assert.equal(host.getSnapshot().room, null);
  assert.ok(
    history.every((s) => s.status !== "error" && (s.error === null || /restarted/.test(s.error))),
    "Failed retries must not show errors or throw players out early"
  );
  // The advice works
  await host.createPrivateRoom({ name: "Host", characterId: 0 });
  assert.equal(host.getSnapshot().status, "connected");
  await Promise.all([host.disconnect(), friend.disconnect()]);
}

/**
 * What the live host does: the server's goodbye never arrives, and a dead
 * connection stays open for another 20 seconds.
 */
async function startSlowHost(serverPort: number): Promise<number> {
  const port = nextPort++;
  const host = net.createServer((client) => {
    const server = net.connect(serverPort, "localhost");
    let isSocket = false;
    client.on("data", (data) => server.write(data));
    server.on("data", (data) => {
      const isGoodbye = isSocket && data[0] === 0x88;
      isSocket ||= data.toString("latin1", 0, 12) === "HTTP/1.1 101";
      if (!isGoodbye) {
        client.write(data);
      }
    });
    server.on("close", () => {
      setTimeout(() => client.destroy(), isSocket ? 20_000 : 0);
    });
    client.on("close", () => server.destroy());
    client.on("error", () => server.destroy());
    server.on("error", () => {});
  });
  await new Promise<void>((resolve) => host.listen(port, resolve));
  return port;
}

async function leaveOnSlowHost() {
  const port = nextPort++;
  await startServer(port);
  const { host, friend } = await lobby(await startSlowHost(port));
  // Quiet lobbies must not be mistaken for lost connections
  await sleep(8000);
  assert.equal(host.getSnapshot().isReconnecting, false);
  assert.equal(host.getSnapshot().room?.playerCount, 2);

  void friend.disconnect();
  assert.equal(friend.getSnapshot().status, "disconnected", "Out at once");
  await until(() => host.getSnapshot().room?.playerCount === 1, "seen leaving", 1000);
  await friend.createPrivateRoom({ name: "Friend", characterId: 1 });
  assert.equal(friend.getSnapshot().status, "connected", "Free to join again");
  void host.disconnect();
  void friend.disconnect();
}

async function restartOnSlowHost() {
  const port = nextPort++;
  const server = await startServer(port);
  const { host, friend } = await lobby(await startSlowHost(port));
  host.sendReadyState(true);
  friend.sendReadyState(true);
  await until(() => state(host) === "IN_PROGRESS", "match on");
  server.kill("SIGTERM");
  await new Promise((r) => server.once("exit", r));
  await startServer(port);
  const start = performance.now();
  await until(() => host.getSnapshot().isReconnecting, "noticed the silence", 9000);
  await until(() => host.getSnapshot().error, "told why", 3000);
  assert.match(host.getSnapshot().error!, /server restarted/);
  assert.ok(performance.now() - start < 9500, "Well before the host gives up");
  void friend.disconnect();
}

/** Passes everything on, half of `delay.ms` later each way. */
async function startFarHost(serverPort: number, delay: { ms: number }): Promise<number> {
  const port = nextPort++;
  const host = net.createServer((client) => {
    const server = net.connect(serverPort, "localhost");
    client.on("data", (data) => setTimeout(() => server.write(data), delay.ms / 2));
    server.on("data", (data) => setTimeout(() => client.write(data), delay.ms / 2));
    server.on("close", () => client.destroy());
    client.on("close", () => server.destroy());
    client.on("error", () => server.destroy());
    server.on("error", () => {});
  });
  await new Promise<void>((resolve) => host.listen(port, resolve));
  return port;
}

async function livePing() {
  const port = nextPort++;
  await startServer(port);
  const delay = { ms: 160 };
  const { host, friend } = await lobby(await startFarHost(port, delay));
  let ping: number | null = null;
  const shown: (number | null)[] = [];
  const stop = host.subscribePing((ms) => shown.push((ping = ms)));
  await until(() => ping !== null, "first ping");
  assert.ok(ping! >= 155 && ping! < 260, `Measures the real delay, got ${ping}`);

  // A busy match keeps measuring, and follows the connection
  host.sendReadyState(true);
  friend.sendReadyState(true);
  await until(() => state(host) === "IN_PROGRESS", "match on");
  delay.ms = 40;
  await until(() => ping !== null && ping < 120, "faster again");
  assert.ok(ping! >= 35, `Got ${ping}`);

  // Unknown while away, then measured again
  shown.length = 0;
  drop(host);
  await until(() => host.getSnapshot().isReconnecting, "dropped");
  assert.equal(ping, null);
  await until(() => !host.getSnapshot().isReconnecting, "back");
  await until(() => ping !== null, "ping after a drop");
  await sleep(3500);
  assert.ok(shown.every((ms) => ms === null || ms < 400), `Stays right: ${shown}`);
  stop();
  await Promise.all([host.disconnect(), friend.disconnect()]);
}

let failures = 0;
try {
  const checks = {
    "Lobby places are held": lobbyDrop(),
    "A host alone in the room": hostAlone(),
    "Away for too long": awayTooLong(),
    "Server killed": restart("SIGKILL"),
    "Server shut down": restart("SIGTERM"),
    "Leaving through a slow host": leaveOnSlowHost(),
    "Restart behind a slow host": restartOnSlowHost(),
    "Live ping": livePing(),
  };
  const results = await Promise.allSettled(Object.values(checks));
  Object.keys(checks).forEach((name, i) => {
    const result = results[i];
    console.log(`${name} ${result.status === "fulfilled" ? "PASSED" : "FAILED"}`);
    if (result.status === "rejected") {
      failures++;
      console.error(result.reason);
    }
  });
  assert.equal(failures, 0);
  console.log("ALL M8.2 LOST CONNECTION TESTS PASSED");
} finally {
  servers.forEach((server) => server.kill("SIGKILL"));
}
process.exit(0);
