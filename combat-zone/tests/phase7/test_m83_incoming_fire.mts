import assert from "node:assert/strict";
import {
  FireTracker,
  HIT_MARK_MS,
  NEAR_MARK_MS,
  SHOOTER_VISIBLE_MS,
} from "../../apps/client/src/players/FireTracker.ts";
import { parseSettings } from "../../apps/client/src/settings.ts";

const me = { x: 0, y: 1.6, z: 0, yaw: 0 };
let sequence = 0;
/** Someone fires from one point and the bullet lands at another. */
const shot = (from: number[], to: number[], shooter = "enemy") => {
  const d = to.map((v, i) => v - from[i]);
  const length = Math.hypot(...d);
  const base = { shooterSessionId: shooter, shotSequence: sequence++, weaponId: "pulse_rifle" as const };
  return {
    ...base,
    originX: from[0], originY: from[1], originZ: from[2],
    dirX: d[0] / length, dirY: d[1] / length, dirZ: d[2] / length,
    hits: [{
      ...base, hitType: "environment" as const, pelletIndex: 0, distance: length,
      positionX: to[0], positionY: to[1], positionZ: to[2],
      normalX: 0, normalY: 1, normalZ: 0,
    }],
  };
};
const damage = (amount: number, x: number, z: number, attacker = "enemy") => ({
  attackerSessionId: attacker, targetSessionId: "me", weaponId: "pulse_rifle" as const,
  shotSequence: sequence++, appliedDamage: amount, remainingHealth: 50, sourceX: x, sourceZ: z,
});

// --- Firing puts a player on the map for a moment, where the shot was fired ---
let fire = new FireTracker();
assert.equal(fire.getShooters(0).length, 0, "Nobody shows before firing");
fire.recordShot(shot([20, 1.6, 0], [20, 1.6, 30]), me, 1000);
assert.deepEqual(fire.getShooters(1000), [{ x: 20, z: 0, strength: 1 }]);
const late = fire.getShooters(1000 + SHOOTER_VISIBLE_MS * 0.9)[0];
assert.ok(late.strength > 0 && late.strength < 0.5, "Fades before it goes");
assert.equal(fire.getShooters(1000 + SHOOTER_VISIBLE_MS).length, 0, "Hidden again");
assert.equal(fire.getIncoming(1000).length, 0, "Shots elsewhere are no threat");

// --- Bullets that come close warn the player, others do not ------------------
const isNear = (from: number[], to: number[], player: typeof me | null = me) => {
  const tracker = new FireTracker();
  tracker.recordShot(shot(from, to), player, 0);
  return tracker.getIncoming(0).length === 1;
};
assert.ok(isNear([0, 1.6, -20], [1, 1.5, 20]), "Past the shoulder");
assert.ok(isNear([0, 1.6, -20], [0.5, 1, -1]), "Into the cover in front");
assert.ok(!isNear([0, 1.6, -20], [5, 1.6, 0]), "Five metres wide");
assert.ok(!isNear([0, 1.6, -20], [0, 1.6, -9]), "Stopped by a wall far away");
assert.ok(!isNear([0, 6.1, -20], [0, 6.1, 20]), "Along the deck above");
assert.ok(!isNear([0, 1.6, -1], [0, 1.6, -30]), "A neighbour firing away");
assert.ok(!isNear([0, 1.6, -20], [0, 1.6, 20], null), "Nobody to warn while dead");

// --- Hits beat misses, add up, and every attacker gets an own mark -----------
fire = new FireTracker();
fire.recordShot(shot([0, 1.6, -20], [0, 1.4, 0]), me, 0);
fire.recordDamage(damage(20, 0, -20), 5);
fire.recordDamage(damage(20, 0, -20), 100);
fire.recordShot(shot([0, 1.6, -20], [1, 1.4, 5]), me, 150);
fire.recordDamage(damage(35, 9, 9, "other"), 160);
assert.deepEqual(
  fire.getIncoming(200).map((mark) => mark.damage),
  [40, 35],
  "A near miss never hides a hit"
);
assert.equal(fire.getIncoming(160 + HIT_MARK_MS).length, 0);
assert.ok(NEAR_MARK_MS < HIT_MARK_MS, "Misses go sooner");
fire.recordDamage(damage(10, 0, -20), 5000);
assert.equal(fire.getIncoming(5000)[0].damage, 10, "Old damage is forgotten");

// --- A new life starts clean --------------------------------------------------
fire.recordShot(shot([3, 1.6, 3], [3, 1.6, 30]), me, 5000);
fire.clearIncoming();
assert.equal(fire.getIncoming(5001).length, 0);
assert.ok(fire.getShooters(5001).length > 0, "Shooters stay on the map");
fire.clear();
assert.equal(fire.getShooters(5001).length, 0);

assert.equal(parseSettings({}).miniMap, true, "On for everyone at first");
assert.equal(parseSettings({ miniMap: false }).miniMap, false);
console.log("ALL M8.3 INCOMING FIRE TESTS PASSED");
