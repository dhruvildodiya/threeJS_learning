import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";
import { WEAPONS } from "../../packages/game-config/dist/index.js";
import {
  RIGGED_VIEW_MODELS,
  RiggedViewModel,
} from "../../apps/client/src/weapons/RiggedViewModel.ts";

const root = path.resolve(import.meta.dirname, "../../apps/client/public");
const STEPS = 240;
/** Faster than this looks like a jump, in metres per second. */
const MAX_SPEED = 6;
/** The part each gun is fed with, and the parts that move on the gun. */
const AMMO: Record<string, string> = { plasma_shotgun: "shell" };
const MOVING = ["mag", "shell", "bolt", "pump", "slide", "cover"];

assert.deepEqual(
  Object.keys(RIGGED_VIEW_MODELS).sort(),
  Object.keys(WEAPONS).sort()
);

for (const [id, url] of Object.entries(RIGGED_VIEW_MODELS)) {
  const file = readFileSync(path.join(root, url));
  const buffer = file.buffer.slice(
    file.byteOffset,
    file.byteOffset + file.byteLength
  );
  const gltf = await new Promise<any>((resolve, reject) =>
    new GLTFLoader().parse(buffer as ArrayBuffer, "", resolve, reject)
  );
  const clipSeconds = (name: string) =>
    gltf.animations.find((c: any) => c.name === name).duration;
  const { reloadTimeSeconds, rpm } = WEAPONS[id as keyof typeof WEAPONS];
  assert.ok(Math.abs(clipSeconds("reload") - reloadTimeSeconds) < 0.05);
  assert.ok(
    clipSeconds("fire") < 0.3 || clipSeconds("fire") <= 60 / rpm,
    `${id}: the next shot cuts off the pump or bolt`
  );
  const model = new RiggedViewModel(gltf);
  const at = (name: string) => {
    const node = model.root.getObjectByName(name);
    assert.ok(node, `${id}: missing ${name}`);
    return node.getWorldPosition(new THREE.Vector3());
  };
  const isShown = (name: string) =>
    model.root.getObjectByName(name)!.scale.x > 0.01;
  const pose = (progress: number | null) => {
    model.update(0, progress);
    model.root.updateMatrixWorld(true);
  };

  // Markers in front of the eye; a wrong clip setup collapses them to zero.
  assert.ok(model.muzzle.z < -0.5, `${id}: muzzle ${model.muzzle.z}`);
  assert.ok(model.sight.z < -0.2 && model.sight.z > model.muzzle.z);

  // The reload leaves and rejoins the idle pose without a pop
  const bones: string[] = [];
  model.root.traverse((node: any) => node.isBone && bones.push(node.name));
  pose(null);
  const rest = new Map(bones.map((b) => [b, at(b)]));
  for (const edge of [0, 1]) {
    pose(edge);
    for (const bone of bones.filter(isShown)) {
      const gap = at(bone).distanceTo(rest.get(bone)!);
      assert.ok(gap < 0.004, `${id}: ${bone} pops ${gap} m at ${edge}`);
    }
  }

  // Arms never stretch, and nothing teleports while in view
  const length = (a: string, b: string) => at(a).distanceTo(at(b));
  pose(0);
  const lengths = ["R", "L"].map((s) => length(`upper${s}`, `hand${s}`));
  assert.ok(lengths.every((l) => l > 0.1));
  const upper = ["R", "L"].map((s) => length(`upper${s}`, `fore${s}`));
  let previous = new Map(bones.map((b) => [b, at(b)]));
  let magTravel = 0;
  const ammo = AMMO[id] ?? "mag";
  const parts = MOVING.filter((b) => bones.includes(b));
  assert.ok(parts.includes(ammo), `${id}: nothing to reload with`);
  let wasShown = new Map(parts.map((b) => [b, isShown(b)]));
  for (let i = 1; i <= STEPS; i++) {
    pose(i / STEPS);
    ["R", "L"].forEach((s, k) => {
      const now = length(`upper${s}`, `fore${s}`);
      assert.ok(Math.abs(now - upper[k]) < 0.002, `${id}: arm ${s} stretches`);
      const reach = length(`fore${s}`, `hand${s}`);
      assert.ok(Math.abs(reach - 0.3) < 0.004, `${id}: forearm ${s} ${reach}`);
    });
    const current = new Map(bones.map((b) => [b, at(b)]));
    const shown = new Map(parts.map((b) => [b, isShown(b)]));
    for (const bone of ["handL", "handR", "foreL", "foreR", "gun", ...parts]) {
      // Hidden parts may jump to where the next one is picked up.
      if (parts.includes(bone) && !(shown.get(bone) && wasShown.get(bone))) {
        continue;
      }
      const moved = current.get(bone)!.distanceTo(previous.get(bone)!);
      const speed = moved / (reloadTimeSeconds / STEPS);
      assert.ok(
        speed < MAX_SPEED,
        `${id}: ${bone} jumps at ${speed} m/s at ${i / STEPS}`
      );
    }
    magTravel = Math.max(magTravel, length(ammo, "gun"));
    previous = current;
    wasShown = shown;
  }
  assert.ok(magTravel > 0.3, `${id}: magazine only moves ${magTravel} m`);

  // Cancelling eases back to idle
  pose(0.4);
  for (let i = 0; i < 60; i++) {
    model.update(1 / 60, null);
  }
  model.root.updateMatrixWorld(true);
  assert.ok(at("handL").distanceTo(rest.get("handL")!) < 0.02);
  model.dispose();
  console.log(`${id}: rigged view model PASSED`);
}
console.log("ALL M7.6 RIGGED VIEW MODEL TESTS PASSED");
