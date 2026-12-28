import assert from "node:assert/strict";
import { WEAPON_LIST, WEAPONS } from "../../packages/game-config/dist/index.js";
import { ServerWeaponStateManager } from "../../apps/server/dist/weapons/ServerWeaponStateManager.js";
import { PlayerState } from "../../apps/server/dist/rooms/schema/GameRoomState.js";
import { WeaponManager } from "../../apps/client/src/weapons/WeaponManager.ts";

// 1. Initial state for all 6 weapons
const mgr = new ServerWeaponStateManager();
const initSnap = mgr.addPlayer("p1", 1000);
assert.equal(initSnap.equippedWeaponId, "pulse_rifle");
assert.equal(initSnap.isReloading, false);
assert.equal(initSnap.weapons.length, 6);
for (const def of WEAPON_LIST) {
  const entry = initSnap.weapons.find((w) => w.weaponId === def.id);
  assert.ok(entry, `Missing weapon ${def.id}`);
  assert.equal(entry.ammoInMagazine, def.magazineSize);
  assert.equal(entry.reserveAmmo, def.reserveAmmo);
}
console.log("1. Initial state for all 6 weapons PASSED");

// 2. Switching validation & dead player rejection & extra payload rejection
const badSwitch1 = mgr.handleSwitchRequest("p1", { weaponId: "bfg_9000" }, true, 1010);
assert.equal(badSwitch1.accepted, false);
assert.equal(badSwitch1.reason, "invalid_payload");

const badSwitch2 = mgr.handleSwitchRequest(
  "p1",
  { weaponId: "rail_sniper", ammoInMagazine: 999 },
  true,
  1020
);
assert.equal(badSwitch2.accepted, false);
assert.equal(badSwitch2.reason, "invalid_payload");

const sameSwitch = mgr.handleSwitchRequest("p1", { weaponId: "pulse_rifle" }, true, 1030);
assert.equal(sameSwitch.accepted, false);
assert.equal(sameSwitch.reason, "already_equipped");

const deadSwitch = mgr.handleSwitchRequest("p1", { weaponId: "rail_sniper" }, false, 1040);
assert.equal(deadSwitch.accepted, false);
assert.equal(deadSwitch.reason, "player_dead");

const goodSwitch = mgr.handleSwitchRequest("p1", { weaponId: "rail_sniper" }, true, 1050);
assert.equal(goodSwitch.accepted, true);
assert.equal(goodSwitch.snapshot.equippedWeaponId, "rail_sniper");
console.log("2. Weapon switching validation PASSED");

// 3. Reload rejections: full magazine, injected fields, dead player
const fullReload = mgr.handleReloadRequest("p1", {}, true, 1060);
assert.equal(fullReload.accepted, false);
assert.equal(fullReload.reason, "magazine_full");

const injectedReload = mgr.handleReloadRequest(
  "p1",
  { reloadTimeSeconds: 0.01 },
  true,
  1070
);
assert.equal(injectedReload.accepted, false);
assert.equal(injectedReload.reason, "invalid_payload");

const deadReload = mgr.handleReloadRequest("p1", {}, false, 1080);
assert.equal(deadReload.accepted, false);
assert.equal(deadReload.reason, "player_dead");

// Verify rate limiting after burst exhaustion
let rateLimited = false;
for (let i = 0; i < 12; i++) {
  const res = mgr.handleSwitchRequest(
    "p1",
    { weaponId: i % 2 === 0 ? "arc_pistol" : "vortex_smg" },
    true,
    1100
  );
  if (!res.accepted && res.reason === "rate_limited") {
    rateLimited = true;
    break;
  }
}
assert.equal(rateLimited, true, "Expected rate limiting after rapid switch spam");
console.log("3. Reload validation & rate limiting PASSED");

// 4. Reload lifecycle using internal state for ammo consumption test (until firing in M5.2+)
const mgr2 = new ServerWeaponStateManager();
const players = new Map<string, PlayerState>();
const ps = new PlayerState();
ps.sessionId = "p2";
ps.isAlive = true;
players.set("p2", ps);
mgr2.addPlayer("p2", 2000);

// Use typed cast via private test harness to verify partial reserve & full reload transfer
const stateMap = (mgr2 as unknown as {
  states: Map<
    string,
    {
      weapons: Map<string, { ammoInMagazine: number; reserveAmmo: number }>;
    }
  >;
}).states;
const p2Weapons = stateMap.get("p2")!.weapons;
p2Weapons.set("pulse_rifle", { ammoInMagazine: 20, reserveAmmo: 6 }); // partial reserve (need 10, have 6)
p2Weapons.set("plasma_shotgun", { ammoInMagazine: 0, reserveAmmo: 0 }); // empty reserve

// Partial reserve reload on pulse_rifle (2s)
const startPartial = mgr2.handleReloadRequest("p2", {}, true, 2100);
assert.equal(startPartial.accepted, true);
assert.equal(startPartial.snapshot.isReloading, true);
assert.equal(startPartial.snapshot.reloadDurationSeconds, WEAPONS.pulse_rifle.reloadTimeSeconds);

// Duplicate reload rejected
const dupReload = mgr2.handleReloadRequest("p2", {}, true, 2200);
assert.equal(dupReload.accepted, false);
assert.equal(dupReload.reason, "already_reloading");

// Halfway through reload -> still reloading, ammo unchanged
const midUpdated = mgr2.update(1.0, players);
assert.equal(midUpdated.length, 0);
assert.equal(ps.isReloading, true);

// Complete reload -> transfers only 6 from reserve (20+6=26, reserve=0)
const doneUpdated = mgr2.update(1.1, players);
assert.deepEqual(doneUpdated, ["p2"]);
assert.equal(ps.isReloading, false);
const afterPartial = mgr2.getOwnerSnapshot("p2")!;
const pulseAfter = afterPartial.weapons.find((w) => w.weaponId === "pulse_rifle")!;
assert.equal(pulseAfter.ammoInMagazine, 26);
assert.equal(pulseAfter.reserveAmmo, 0);

// Empty reserve rejected
const emptyRes = mgr2.handleReloadRequest("p2", {}, true, 4500);
assert.equal(emptyRes.accepted, false);
assert.equal(emptyRes.reason, "reserve_empty");

// Switch to heavy_rifle (ammo preserved on pulse_rifle)
p2Weapons.set("heavy_rifle", { ammoInMagazine: 10, reserveAmmo: 50 });
const swHeavy = mgr2.handleSwitchRequest("p2", { weaponId: "heavy_rifle" }, true, 4600);
assert.equal(swHeavy.accepted, true);
assert.equal(
  swHeavy.snapshot.weapons.find((w) => w.weaponId === "pulse_rifle")!.ammoInMagazine,
  26,
  "Ammo must persist across weapon switch"
);

// Start reload then cancel by switching weapon
const relHeavy = mgr2.handleReloadRequest("p2", {}, true, 4700);
assert.equal(relHeavy.accepted, true);
const swCancel = mgr2.handleSwitchRequest("p2", { weaponId: "arc_pistol" }, true, 4800);
assert.equal(swCancel.accepted, true);
assert.equal(swCancel.snapshot.isReloading, false);
assert.equal(
  swCancel.snapshot.weapons.find((w) => w.weaponId === "heavy_rifle")!.ammoInMagazine,
  10,
  "Cancelled reload must not transfer ammo"
);

// Start reload then cancel by death
p2Weapons.set("arc_pistol", { ammoInMagazine: 4, reserveAmmo: 20 });
assert.equal(mgr2.handleReloadRequest("p2", {}, true, 4900).accepted, true);
ps.isAlive = false;
const deathCancelled = mgr2.update(0.1, players);
assert.deepEqual(deathCancelled, ["p2"]);
assert.equal(ps.isReloading, false);
assert.equal(
  mgr2.getOwnerSnapshot("p2")!.weapons.find((w) => w.weaponId === "arc_pistol")!.ammoInMagazine,
  4
);

// Respawn reset restores full ammo & equips pulse_rifle
const respawnSnap = mgr2.resetPlayer("p2")!;
assert.equal(respawnSnap.equippedWeaponId, "pulse_rifle");
assert.equal(respawnSnap.isReloading, false);
for (const def of WEAPON_LIST) {
  const w = respawnSnap.weapons.find((x) => x.weaponId === def.id)!;
  assert.equal(w.ammoInMagazine, def.magazineSize);
  assert.equal(w.reserveAmmo, def.reserveAmmo);
}

// Cleanup
assert.equal(mgr2.removePlayer("p2"), true);
assert.equal(mgr2.hasPlayer("p2"), false);
mgr2.clear();
mgr.clear();
console.log("4. Reload transfer, cancel on switch/death, respawn reset & cleanup PASSED");

// 5. Offline client WeaponManager regression
const clientWeapons = new WeaponManager();
assert.equal(clientWeapons.getEquippedWeapon()?.definition.id, "pulse_rifle");
assert.ok(clientWeapons.tryFire(1000, true, true));
assert.equal(clientWeapons.getEquippedWeapon()?.ammoInMagazine, 29);
assert.equal(clientWeapons.startReload(), true);
assert.equal(clientWeapons.update(WEAPONS.pulse_rifle.reloadTimeSeconds + 0.05), true);
assert.equal(clientWeapons.getEquippedWeapon()?.ammoInMagazine, 30);
assert.equal(clientWeapons.switchWeaponBySlot(3), true);
assert.equal(clientWeapons.getEquippedWeapon()?.definition.id, "rail_sniper");
console.log("5. Offline client WeaponManager regression PASSED");

console.log("ALL M5.1 WEAPON STATE TESTS PASSED");
