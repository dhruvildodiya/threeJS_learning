// The bullet a player sees must be the bullet the server counts, also while they
// strafe, stop, aim and hold the trigger, and also on an uneven connection.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import {
  ShotAccuracy,
  WEAPONS,
  createShotRng,
} from "../../packages/game-config/dist/index.js";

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
type Vector = [number, number, number];
type Room = any;

/** The same maths as the client's WeaponShooter, for one bullet. */
function bulletDirection(yaw: number, pitch: number, spread: number, shot: number): Vector {
  const f: Vector = [
    -Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch),
  ];
  const right: Vector = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: Vector = [
    right[1] * f[2] - right[2] * f[1],
    right[2] * f[0] - right[0] * f[2],
    right[0] * f[1] - right[1] * f[0],
  ];
  const rng = createShotRng(shot);
  const angle = rng() * Math.PI * 2;
  const radius = Math.sqrt(rng()) * spread;
  const d = f.map(
    (v, i) => v + right[i]! * Math.cos(angle) * radius + up[i]! * Math.sin(angle) * radius
  );
  const length = Math.hypot(...d);
  return d.map((v) => v / length) as Vector;
}

async function agreement(maxHoldMs: number): Promise<void> {
  const url = `ws://localhost:${PORT}`;
  const a: Room = await new Client(url).create("game_room", { name: "A" });
  const b: Room = await new Client(url).joinById(a.roomId, { name: "B" });
  const seen: any[] = [];
  a.onMessage("*", () => {});
  b.onMessage("weapon_shot", (event: any) => seen.push(event));
  b.onMessage("*", () => {});
  await sleep(300);
  for (const room of [a, b]) room.send("player_ready", { isReady: true });
  while (a.state.matchState !== "IN_PROGRESS") await sleep(10);

  // Messages keep their order but arrive in clumps, like on a phone network.
  const outbox: [string, unknown][] = [];
  let nextFlushAt = 0;
  const flush = () => {
    if (performance.now() < nextFlushAt) return;
    for (const [type, data] of outbox.splice(0)) a.send(type, data);
    nextFlushAt = performance.now() + Math.random() * maxHoldMs;
  };

  const accuracy = new ShotAccuracy();
  const rifle = WEAPONS.pulse_rifle;
  const yaw = a.state.players.get(a.sessionId).yaw;
  const pitch = 0.3;
  const expected: { direction: Vector; spread: number }[] = [];
  const start = performance.now();
  for (let step = 0; step < 420; step++) {
    const isActive = step >= 120;
    const isFiring = isActive && step % 60 < 36;
    if (isFiring && step % 6 === 0 && expected.length < rifle.magazineSize) {
      const spread = accuracy.getSpreadRadians(rifle);
      const shotSequence = expected.length;
      expected.push({
        direction: bulletDirection(yaw, pitch, spread, shotSequence),
        spread,
      });
      outbox.push([
        "weapon_fire",
        { shotSequence, yaw, pitch, isNewTriggerPress: step % 60 === 0 },
      ]);
      accuracy.recordShot(rifle);
    }
    const right = isActive ? [1, 0, -1, 0, 1][Math.floor(step / 25) % 5]! : 0;
    const isAiming = isActive && Math.floor(step / 40) % 2 === 1;
    outbox.push([
      "movement_input",
      {
        sequence: step,
        forward: 0,
        right,
        yaw,
        pitch,
        isSprinting: false,
        isCrouching: false,
        jump: false,
        isAiming,
      },
    ]);
    accuracy.step(
      {
        isGrounded: true,
        isMoving: right !== 0,
        isSprinting: false,
        isCrouching: false,
      },
      isAiming,
      1 / 60
    );
    flush();
    await sleep(start + ((step + 1) * 1000) / 60 - performance.now());
  }
  nextFlushAt = 0;
  flush();
  await sleep(400);
  await Promise.all([a.leave(), b.leave()]);

  // Clumped shots can hit the fire-rate limit; the rest must still agree.
  assert.ok(seen.length >= expected.length * 0.8, `Only ${seen.length} shots arrived`);
  const misses = seen.map((event) => {
    const hit = event.hits[0];
    const d = [
      hit.positionX - event.originX,
      hit.positionY - event.originY,
      hit.positionZ - event.originZ,
    ];
    const length = Math.hypot(...d);
    const want = expected[event.shotSequence]!.direction;
    // How far apart both bullets land, in centimetres at 20 m.
    return Math.hypot(...d.map((v, i) => v / length - want[i]!)) * 2000;
  });
  const spreads = expected.map((shot) => shot.spread);
  const worst = Math.max(...misses);
  const same = misses.filter((miss) => miss < 1).length;
  console.log(
    `   held up to ${maxHoldMs} ms: ${same}/${misses.length} bullets identical, ` +
      `worst ${worst.toFixed(1)} cm apart at 20 m`
  );
  assert.ok(Math.max(...spreads) > Math.min(...spreads) * 3, "Spread varied");
  if (maxHoldMs === 0) {
    assert.ok(same >= misses.length - 1, `Only ${same}/${misses.length} matched`);
  }
  // A shot the limit dropped leaves the server's burst one shot shorter.
  assert.ok(worst < 25, `One bullet landed ${worst.toFixed(0)} cm away`);
}

try {
  await Promise.all([agreement(0), agreement(60), agreement(120)]);
  console.log("ALL M8.4 SHOT AGREEMENT TESTS PASSED");
} finally {
  server.kill();
}
process.exit(0);
