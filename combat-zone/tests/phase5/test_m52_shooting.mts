import assert from "node:assert/strict";
import { WEAPON_LIST, WEAPONS } from "../../packages/game-config/dist/index.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { WeaponManager } from "../../apps/client/src/weapons/WeaponManager.ts";

const mgr = new ServerWeaponStateManager();
const ps = new PlayerState();
ps.sessionId = "s1";
ps.isAlive = true;
ps.positionX = 10;
ps.positionY = 0;
ps.positionZ = -5;
ps.isCrouching = false;

mgr.addPlayer("s1", 1000);
let seq = 0;
let now = 1000;

// 1. Fire all 6 weapons & verify ammo, origin, direction, and switch cooldown preservation
for (let i = 0; i < WEAPON_LIST.length; i++) {
  const def = WEAPON_LIST[i];
  if (i > 0) {
    const sw = mgr.handleSwitchRequest("s1", { weaponId: def.id }, true, now);
    assert.equal(sw.accepted, true);
  }
  const fired = mgr.handleFireRequest(
    "s1",
    { shotSequence: seq++, yaw: 0, pitch: 0, isNewTriggerPress: true },
    ps,
    now
  );
  assert.equal(fired.accepted, true, `Expected ${def.id} fire to succeed`);
  const entry = fired.ownerSnapshot.weapons.find((w) => w.weaponId === def.id)!;
  assert.equal(entry.ammoInMagazine, def.magazineSize - 1);
  assert.equal(fired.shotEvent.shooterSessionId, "s1");
  assert.equal(fired.shotEvent.weaponId, def.id);
  assert.ok(Math.abs(fired.shotEvent.originY - 1.62) < 0.001);
  assert.ok(Math.abs(fired.shotEvent.dirZ + 1) < 0.001);
  assert.ok(Math.abs(Math.hypot(fired.shotEvent.dirX, fired.shotEvent.dirY, fired.shotEvent.dirZ) - 1) < 0.0001);

  // Immediately switching weapons MUST NOT bypass the fire-rate cooldown
  if (i + 1 < WEAPON_LIST.length) {
    const nextDef = WEAPON_LIST[i + 1];
    mgr.handleSwitchRequest("s1", { weaponId: nextDef.id }, true, now + 5);
    const early = mgr.handleFireRequest(
      "s1",
      { shotSequence: seq, yaw: 0, pitch: 0, isNewTriggerPress: true },
      ps,
      now + 10
    );
    assert.equal(early.accepted, false);
    assert.equal(early.reason, "fire_rate_limited");
    // Switch back to keep loop order clean
    mgr.handleSwitchRequest("s1", { weaponId: def.id }, true, now + 12);
  }

  now += Math.ceil(60_000 / def.rpm) + 20;
}
console.log("1. All 6 weapons fire, origin/direction & switch-cooldown PASSED");

// 2. Single-fire vs auto behavior & crouch eye height
ps.isCrouching = true;
// Currently on heavy_rifle (auto)
const autoHeld = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq++, yaw: 0, pitch: 0, isNewTriggerPress: false },
  ps,
  now
);
assert.equal(autoHeld.accepted, true);
assert.ok(Math.abs(autoHeld.shotEvent.originY - 1.08) < 0.001, "Expected crouch eye height 1.08");
now += 1000;

// Switch to rail_sniper (single-fire)
mgr.handleSwitchRequest("s1", { weaponId: "rail_sniper" }, true, now);
const singleHeld = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq, yaw: 0, pitch: 0, isNewTriggerPress: false },
  ps,
  now
);
assert.equal(singleHeld.accepted, false);
assert.equal(singleHeld.reason, "trigger_not_released");
console.log("2. Auto vs single-fire & crouch eye height PASSED");

// 3. Duplicate/outdated sequence, invalid aim, injected fields, dead player
const dup = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq - 1, yaw: 0, pitch: 0, isNewTriggerPress: true },
  ps,
  now
);
assert.equal(dup.accepted, false);
assert.equal(dup.reason, "outdated_sequence");

const badPitch = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq, yaw: 0, pitch: 99, isNewTriggerPress: true },
  ps,
  now
);
assert.equal(badPitch.accepted, false);
assert.equal(badPitch.reason, "invalid_payload");

const injected = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq, yaw: 0, pitch: 0, isNewTriggerPress: true, damage: 9999 },
  ps,
  now
);
assert.equal(injected.accepted, false);
assert.equal(injected.reason, "invalid_payload");

ps.isAlive = false;
const deadFire = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq, yaw: 0, pitch: 0, isNewTriggerPress: true },
  ps,
  now
);
assert.equal(deadFire.accepted, false);
assert.equal(deadFire.reason, "player_dead");
ps.isAlive = true;
console.log("3. Sequence, aim, payload & dead-player validation PASSED");

// 4. Reloading rejection & empty magazine rejection
mgr.handleReloadRequest("s1", {}, true, now);
const whileReload = mgr.handleFireRequest(
  "s1",
  { shotSequence: seq, yaw: 0, pitch: 0, isNewTriggerPress: true },
  ps,
  now + 2000
);
assert.equal(whileReload.accepted, false);
assert.equal(whileReload.reason, "reloading");

// Respawn reset clears cooldown & sequence & restores full ammo
mgr.resetPlayer("s1");
const postRespawn = mgr.handleFireRequest(
  "s1",
  { shotSequence: 0, yaw: 0, pitch: 0, isNewTriggerPress: true },
  ps,
  now + 10
);
assert.equal(postRespawn.accepted, true);
assert.equal(
  postRespawn.ownerSnapshot.weapons.find((w) => w.weaponId === "pulse_rifle")!.ammoInMagazine,
  WEAPONS.pulse_rifle.magazineSize - 1
);

// Cleanup
assert.equal(mgr.removePlayer("s1"), true);
mgr.clear();
console.log("4. Reload block, respawn reset & cleanup PASSED");

// 5. Offline client WeaponManager regression
const clientWeapons = new WeaponManager();
assert.ok(clientWeapons.tryFire(1000, true, true));
assert.equal(clientWeapons.getEquippedWeapon()?.ammoInMagazine, 29);
console.log("5. Offline client regression PASSED");

console.log("ALL M5.2 SHOOTING TESTS PASSED");
