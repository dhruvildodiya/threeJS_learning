import { spawnSync } from "node:child_process";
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
];

for (const suite of suites) {
  console.log(`\n=== Running ${suite} ===`);
  const result = spawnSync(tsxBin, [path.join(rootDir, suite)], {
    cwd: rootDir,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log(`\nAll ${suites.length} test suites PASSED.`);
