import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";
import { WEAPONS, type WeaponId } from "../../packages/game-config/dist/index.js";
import type { HandlingSound } from "../../apps/client/src/audio/handlingSounds.ts";
import { RIGGED_VIEW_MODELS } from "../../apps/client/src/weapons/RiggedViewModel.ts";
import {
  FIRE_CUES,
  RELOAD_CUES,
  WeaponSoundCues,
  type SoundCue,
} from "../../apps/client/src/weapons/weaponSoundCues.ts";

// --- Cues match the motion baked into the models ---------------------------
const STEP = 1 / 120;
const TOLERANCE = 0.045;
const problems: string[] = [];
const root = path.resolve(import.meta.dirname, "../../apps/client/public");
const CLOSING = ["magIn", "cellIn", "boltHome", "boltLock", "pumpHome", "coverShut"];
const MECHANICAL = ["mag", "shell", "bolt", "pump", "slide", "cover"];

/** When each gun part starts, stops or turns a corner, and when it closes. */
function findEvents(scene: any, clip: any) {
  const mixer = new THREE.AnimationMixer(scene);
  mixer.clipAction(clip).play();
  const gun = scene.getObjectByName("gun");
  const parts = MECHANICAL.map((name) => scene.getObjectByName(name)).filter(Boolean);
  // A point off the hinge, so lifting and turning count as motion too.
  const sample = (time: number) => {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    return parts.map((part: any) => ({
      shown: part.scale.x > 0.5,
      at: gun.worldToLocal(part.localToWorld(new THREE.Vector3(0.05, 0.05, 0.05))),
    }));
  };
  const home = sample(0).map((s: any) => s.at);
  const edges: number[] = [];
  const closes: { part: string; at: number }[] = [];
  let before = sample(0);
  const heading = parts.map(() => new THREE.Vector3());
  const wasMoving = parts.map(() => false);
  const wasHome = parts.map(() => true);
  for (let t = STEP; t < clip.duration - STEP; t += STEP) {
    const now = sample(t);
    parts.forEach((part: any, i: number) => {
      const speed = now[i].at.distanceTo(before[i].at) / STEP;
      const moving = now[i].shown && before[i].shown && speed > 0.1;
      const step = now[i].at.clone().sub(before[i].at);
      // Sharper than 32 degrees: a slide turning back, or a bolt turned then pulled.
      const corner =
        step.dot(heading[i]) < 0.85 * step.length() * heading[i].length();
      if (moving !== wasMoving[i] || (moving && corner)) {
        edges.push(t);
        wasMoving[i] = moving;
      }
      heading[i].copy(step);
      const isHome = now[i].at.distanceTo(home[i]) < 0.004;
      if (isHome && !wasHome[i] && now[i].shown) {
        closes.push({ part: part.name, at: t });
      }
      wasHome[i] = isHome;
    });
    before = now;
  }
  return { edges, closes };
}

function checkCues(id: string, scene: any, clip: any, cues: readonly SoundCue[]) {
  const { edges, closes } = findEvents(scene, clip);
  for (let i = 1; i < cues.length; i++) {
    assert.ok(cues[i].at > cues[i - 1].at, `${id}: cues out of order`);
  }
  for (const { at, sound } of cues) {
    assert.ok(at < clip.duration, `${id}: ${sound} is after the end`);
    if (sound === "rustle" || sound === "slap") {
      continue; // made by a hand, not a gun part
    }
    const gap = Math.min(...edges.map((e) => Math.abs(e - at)));
    if (gap > TOLERANCE) {
      problems.push(`${id}: ${sound} at ${at} s is ${gap.toFixed(3)} s off`);
    }
  }
  assert.ok(closes.length > 0, `${id}: nothing closes`);
  for (const { part, at } of closes) {
    if (!cues.some((c) => CLOSING.includes(c.sound) && Math.abs(c.at - at) <= TOLERANCE)) {
      problems.push(`${id}: ${part} closes silently at ${at.toFixed(3)} s`);
    }
  }
}

for (const [id, url] of Object.entries(RIGGED_VIEW_MODELS)) {
  const file = readFileSync(path.join(root, url));
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  const gltf = await new Promise<any>((resolve, reject) =>
    new GLTFLoader().parse(buffer as ArrayBuffer, "", resolve, reject)
  );
  const find = (name: string) => gltf.animations.find((c: any) => c.name === name);
  checkCues(`${id} reload`, gltf.scene, find("reload"), RELOAD_CUES[id as WeaponId]);
  const fireCues = FIRE_CUES[id as WeaponId];
  if (fireCues) {
    checkCues(`${id} fire`, gltf.scene, find("fire"), fireCues);
  }
}
assert.deepEqual(problems, []);
console.log("1. Sounds match the animations PASSED");

// --- Playback ---------------------------------------------------------------
let heard: HandlingSound[] = [];
const cues = new WeaponSoundCues((sound) => heard.push(sound));
const names = (list: readonly SoundCue[]) => list.map((c) => c.sound);
const listen = (run: () => void) => {
  heard = [];
  run();
  return heard;
};
const reload = (id: WeaponId, fps: number, from = 0, to = 1) => {
  const seconds = WEAPONS[id].reloadTimeSeconds;
  for (let t = from * seconds; t < to * seconds; t += 1 / fps) {
    cues.update(id, t / seconds, 1 / fps);
  }
};
const idle = (id: WeaponId, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) {
    cues.update(id, null, 1 / 60);
  }
};

for (const id of Object.keys(WEAPONS) as WeaponId[]) {
  for (const fps of [20, 60, 144]) {
    idle(id, 0.1);
    assert.deepEqual(listen(() => reload(id, fps)), names(RELOAD_CUES[id]), `${id} ${fps}`);
  }
}
console.log("2. Every sound plays once at any frame rate PASSED");

idle("rail_sniper", 0.1);
assert.deepEqual(
  listen(() => {
    cues.fired("rail_sniper");
    idle("rail_sniper", 1.3);
  }),
  names(FIRE_CUES.rail_sniper!)
);
// Reloading takes over from the pump
assert.ok(
  !listen(() => {
    idle("plasma_shotgun", 0.05);
    cues.fired("plasma_shotgun");
    idle("plasma_shotgun", 0.1);
    reload("plasma_shotgun", 60, 0, 0.5);
  }).includes("pumpBack")
);
// Cancelled and switched weapons fall silent
assert.deepEqual(
  listen(() => {
    idle("rail_sniper", 0.05);
    cues.fired("rail_sniper");
    cues.cancel();
    idle("rail_sniper", 1.3);
    cues.fired("rail_sniper");
    idle("arc_pistol", 1.3);
    idle("rail_sniper", 1.3);
  }),
  []
);
// A server correction backwards repeats nothing; a long stall does not pile up
idle("pulse_rifle", 0.1);
const corrected = listen(() => {
  reload("pulse_rifle", 60, 0, 0.3);
  reload("pulse_rifle", 60, 0.26, 1);
});
assert.deepEqual(corrected, names(RELOAD_CUES.pulse_rifle));
idle("pulse_rifle", 0.1);
assert.deepEqual(
  listen(() => {
    cues.update("pulse_rifle", 0, 0);
    cues.update("pulse_rifle", 0.95, 1.9);
  }),
  []
);
console.log("3. Interruptions PASSED");
console.log("ALL M7.7 WEAPON SOUND TESTS PASSED");
