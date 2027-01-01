import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxBin = path.join(rootDir, "apps/server/node_modules/.bin/tsx");

const suites = [
  "tests/phase5/test_m51_weapons.mts",
  "tests/phase5/test_m52_shooting.mts",
  "tests/phase5/test_m53_hitdetection.mts",
  "tests/phase5/test_m54_damage.mts",
  "tests/phase5/test_m55_respawn.mts",
  "tests/phase5/test_m56_scoring.mts",
  "tests/phase5/test_m57_sync.mts",
  "tests/phase6/test_m61_match.mts",
  "tests/phase6/test_m62_lobby.mts",
  "tests/phase6/test_m63_countdown.mts",
  "tests/phase6/test_m64_timer.mts",
  "tests/phase6/test_m65_victory.mts",
  "tests/phase6/test_m66_results.mts",
  "tests/phase6/test_m67_rematch.mts",
  "tests/phase6/test_m68_e2e.mts",
  "tests/phase7/test_m71_combat_rules.mts",
  "tests/phase7/test_m72_live_netcode.mts",
  "tests/phase7/test_m74_atmosphere.mts",
  "tests/phase7/test_m75_input.mts",
  "tests/phase7/test_m76_rigged_viewmodel.mts",
  "tests/phase7/test_m77_weapon_sounds.mts",
  "tests/phase7/test_m78_rooms.mts",
  "tests/phase7/test_m79_uneven_network.mts",
  "tests/phase7/test_m80_respawn.mts",
  "tests/phase7/test_m81_characters.mts",
  "tests/phase7/test_m82_lost_connection.mts",
  "tests/phase7/test_m83_incoming_fire.mts",
  "tests/phase7/test_m84_shot_agreement.mts",
  "tests/phase7/test_m85_arena_copies.mts",
  "tests/phase7/test_m86_practice_bots.mts",
  "tests/phase7/test_m87_full_room.mts",
  "tests/phase7/test_m88_peek.mts",
  "tests/phase7/test_m89_teams.mts",
  "tests/phase7/test_m90_freight_depot.mts",
  "tests/phase7/test_m91_no_wall_climbing.mts",
  "tests/phase7/test_m92_arena_switch.mts",
];

// Suites are independent processes, so run a few side by side.
const concurrency = Math.min(4, Math.max(1, os.availableParallelism() - 1));

function runSuite(suite) {
  return new Promise((resolve) => {
    const child = spawn(tsxBin, [path.join(rootDir, suite)], { cwd: rootDir });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => resolve({ ok: false, output: String(error) }));
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });
}

const failed = [];
const queue = [...suites];
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    for (let suite = queue.shift(); suite; suite = queue.shift()) {
      const { ok, output } = await runSuite(suite);
      console.log(`\n=== ${suite} ===\n${output.trimEnd()}`);
      if (!ok) {
        failed.push(suite);
      }
    }
  })
);

if (failed.length > 0) {
  console.error(`\nFAILED: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`\nAll ${suites.length} test suites PASSED.`);
