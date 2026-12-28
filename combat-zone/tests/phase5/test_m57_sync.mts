import assert from "node:assert/strict";
import {
  CombatEventTracker,
  computeDamageIndicatorAngle,
} from "../../apps/client/src/players/combatEventUtils.ts";

// 1. CombatEventTracker deduplication, self-exclusion & stale rejection
{
  const tracker = new CombatEventTracker();

  const remoteShot = {
    shooterSessionId: "r1",
    weaponId: "pulse_rifle" as const,
    shotSequence: 10,
    originX: 0, originY: 1.6, originZ: 0,
    dirX: 0, dirY: 0, dirZ: -1,
    hits: [],
  };
  // Local self-shot excluded
  assert.equal(tracker.shouldProcessShot(remoteShot, "r1"), false);
  // First remote shot accepted, duplicate rejected
  assert.equal(tracker.shouldProcessShot(remoteShot, "local"), true);
  assert.equal(tracker.shouldProcessShot(remoteShot, "local"), false);

  // Hit confirmation dedupe & zero-hit ignore
  assert.equal(
    tracker.shouldProcessHitConfirm({
      weaponId: "plasma_shotgun",
      shotSequence: 4,
      hitCount: 0,
      eliminated: false,
    }),
    false
  );
  assert.equal(
    tracker.shouldProcessHitConfirm({
      weaponId: "plasma_shotgun",
      shotSequence: 4,
      hitCount: 5,
      eliminated: false,
    }),
    true
  );
  assert.equal(
    tracker.shouldProcessHitConfirm({
      weaponId: "plasma_shotgun",
      shotSequence: 4,
      hitCount: 5,
      eliminated: false,
    }),
    false
  );

  // Damage stale event rejection when dead & duplicate rejection
  const dmg = {
    attackerSessionId: "r1",
    targetSessionId: "local",
    weaponId: "rail_sniper" as const,
    shotSequence: 2,
    appliedDamage: 80,
    remainingHealth: 20,
  };
  assert.equal(tracker.shouldProcessDamage(dmg, false), false, "Dead player ignores stale damage");
  assert.equal(tracker.shouldProcessDamage(dmg, true), true);
  assert.equal(tracker.shouldProcessDamage(dmg, true), false);

  // Reset allows fresh sequence 4 / 2 after respawn/disconnect
  tracker.reset();
  assert.equal(
    tracker.shouldProcessHitConfirm({
      weaponId: "plasma_shotgun",
      shotSequence: 4,
      hitCount: 2,
      eliminated: true,
    }),
    true
  );
  assert.equal(tracker.shouldProcessDamage(dmg, true), true);
  console.log("1. CombatEventTracker deduplication, stale rejection & reset PASSED");
}

// 2. Directional damage indicator angle calculation
{
  // Facing -Z (yaw = 0)
  const front = computeDamageIndicatorAngle(0, -10, 0, 0, 0);
  const right = computeDamageIndicatorAngle(10, 0, 0, 0, 0);
  const left = computeDamageIndicatorAngle(-10, 0, 0, 0, 0);
  const back = computeDamageIndicatorAngle(0, 10, 0, 0, 0);
  assert.ok(Math.abs(front - 0) < 0.01, `Expected 0°, got ${front}`);
  assert.ok(Math.abs(right - 90) < 0.01, `Expected 90°, got ${right}`);
  assert.ok(Math.abs(left + 90) < 0.01, `Expected -90°, got ${left}`);
  assert.ok(Math.abs(Math.abs(back) - 180) < 0.01, `Expected ±180°, got ${back}`);
  console.log("2. Directional damage indicator angles PASSED");
}

console.log("ALL M5.7 COMBAT SYNCHRONIZATION UNIT TESTS PASSED");
