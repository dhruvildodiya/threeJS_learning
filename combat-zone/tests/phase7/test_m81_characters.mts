import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CROUCH_EYE_HEIGHT,
  getPeekOffset,
  MOVEMENT_CONFIG,
  STAND_EYE_HEIGHT,
  WEAPONS,
  type WeaponId,
} from "../../packages/game-config/src/index.ts";
import * as THREE from "../../apps/client/node_modules/three/build/three.module.js";
import { GLTFLoader } from "../../apps/client/node_modules/three/examples/jsm/loaders/GLTFLoader.js";
import {
  CHARACTER_GRIPS,
  HELD_WEAPON_SCALE,
} from "../../apps/client/src/players/characterGrips.ts";
import {
  CharacterRig,
  type CharacterStance,
} from "../../apps/client/src/players/CharacterRig.ts";
import { CharacterGlow } from "../../apps/client/src/players/CharacterGlow.ts";

Object.assign(globalThis, { self: globalThis });

const STANDING: CharacterStance = {
  forwardSpeed: 0,
  leftSpeed: 0,
  verticalSpeed: 0,
  pitch: 0,
  isGrounded: true,
  isCrouching: false,
  peek: 0,
  isAlive: true,
  reloadProgress: null,
};
const DT = 1 / 60;
/** Wrist to the middle of the palm. */
const PALM = 0.115;

const capsule = (half: number) => 2 * (half + MOVEMENT_CONFIG.capsuleRadius);
const STAND_HEIGHT = capsule(MOVEMENT_CONFIG.standHalfHeight);
const CROUCH_HEIGHT = capsule(MOVEMENT_CONFIG.crouchHalfHeight);

/** Every part of an opponent gets a red edge, which goes out when they die. */
function checkGlow(name: string, model: THREE.Object3D): void {
  const parts = () => {
    const meshes: THREE.SkinnedMesh[] = [];
    model.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh) meshes.push(child);
    });
    return meshes;
  };
  const bodies = parts();
  const glow = new CharacterGlow(model);
  const outlines = parts().filter((mesh) => mesh.name === "CharacterOutline");
  assert.equal(outlines.length, bodies.length, `${name}: a part has no outline`);
  assert.ok(outlines.every(({ material }) => (material as THREE.Material).depthTest), "Walls hide the glow");

  // Fails when a new version of three renames the places the glow hooks into.
  const compile = (mesh: THREE.SkinnedMesh, lib: { vertexShader: string; fragmentShader: string }) => {
    const shader = { ...lib, uniforms: {} as Record<string, { value: unknown }> };
    (mesh.material as THREE.Material).onBeforeCompile(shader as never, null as never);
    return shader;
  };
  const rim = compile(bodies[0]!, THREE.ShaderLib.standard);
  assert.match(rim.fragmentShader, /totalEmissiveRadiance \+= uRimColor/);
  assert.match(compile(outlines[0]!, THREE.ShaderLib.basic).vertexShader, /outward/);

  glow.setVisible(false);
  assert.ok(outlines.every((mesh) => !mesh.visible) && rim.uniforms.uRim!.value === 0);
  glow.setVisible(true);
  assert.ok(outlines.every((mesh) => mesh.visible) && Number(rim.uniforms.uRim!.value) > 0);
}

for (const name of ["swat", "scifi", "spacesuit", "punk"]) {
  const file = readFileSync(
    path.resolve(import.meta.dirname, `../../apps/client/public/models/characters/${name}.glb`)
  );
  const gltf = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer,
    ""
  );
  const model = gltf.scene;
  // As in the game: turned around, somewhere in the arena.
  model.rotation.y = Math.PI;
  const player = new THREE.Group();
  player.position.set(7, 1.5, -3);
  player.rotation.y = 2.1;
  player.add(model);

  assert.ok(!(model.getObjectByName("Pistol") instanceof THREE.Mesh), "No second gun");
  const rig = CharacterRig.create(model, gltf.animations);
  assert.ok(rig, `${name} has the skeleton and clips`);

  const at = (bone: string) => {
    const found = model.getObjectByName(bone)!;
    return model.worldToLocal(found.getWorldPosition(new THREE.Vector3()));
  };
  const palm = (bone: string) => {
    const found = model.getObjectByName(bone)!;
    return model.worldToLocal(found.localToWorld(new THREE.Vector3(0, PALM, 0)));
  };
  const onGun = ([x, y]: readonly [number, number]) =>
    new THREE.Vector3(0, y * HELD_WEAPON_SCALE, x * HELD_WEAPON_SCALE)
      .applyQuaternion(rig.gunMount.quaternion)
      .add(rig.gunMount.position);
  /** How close the right fingers get to the left wrist and forearm. */
  const handGap = () => {
    const arm = new THREE.Line3(at("LowerArmL"), at("WristL"));
    const nearest = new THREE.Vector3();
    return Math.min(
      ...["Index", "Middle", "Ring", "Pinky"].flatMap((finger) =>
        [2, 3, 4].map((joint) => {
          const point = at(`${finger}${joint}R`);
          return arm.closestPointToPoint(point, true, nearest).distanceTo(point);
        })
      )
    );
  };
  const run = (stance: Partial<CharacterStance>, seconds = 0.7, check?: () => void) => {
    for (let t = 0; t < seconds; t += DT) {
      rig.update({ ...STANDING, ...stance }, DT);
      player.updateMatrixWorld(true);
      check?.();
    }
  };
  /** Top of the skull; hair and helmets stick out further. */
  const headTop = () => at("Head").y + 0.24;

  rig.setGrip(CHARACTER_GRIPS.pulse_rifle);
  run({}, 1);
  const idle = { head: at("Head"), knee: at("LowerLegL"), hand: at("WristR") };
  assert.ok(Math.abs(headTop() - STAND_HEIGHT) < 0.08, `${name} fills the standing hitbox`);

  // Crouching bends the knees instead of squashing the body
  run({ isCrouching: true });
  const crouched = headTop();
  assert.ok(
    crouched < CROUCH_HEIGHT + 0.1 && crouched > CROUCH_HEIGHT - 0.12,
    `${name} fits the crouched hitbox: ${crouched.toFixed(2)} of ${CROUCH_HEIGHT.toFixed(2)}`
  );
  assert.ok(Math.abs(at("FootR").y - 0.023) < 0.02, "The front foot stays on the floor");
  assert.ok(at("LowerLegR").z > at("UpperLegR").z + 0.2, "The front knee points ahead");

  // Leaning moves the head to where the server lets it be hit, on planted feet
  for (const isCrouching of [false, true]) {
    run({ isCrouching });
    const feet = [at("FootL"), at("FootR")];
    const upright = at("Head");
    for (const peek of [-1, 1]) {
      run({ isCrouching, peek });
      const eyes = getPeekOffset(peek, isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT, 0);
      const moved = at("Head").sub(upright);
      const label = `${name} ${isCrouching ? "crouched" : "standing"} ${peek}`;
      if (process.env.SHOW) console.log(label, "head", moved.toArray().map((v) => v.toFixed(2)).join(" "), "eyes", (-eyes.x).toFixed(2), eyes.y.toFixed(2), "gun", rig.gunMount.position.x.toFixed(2), "palm", palm("WristR").distanceTo(onGun(CHARACTER_GRIPS.pulse_rifle.grip)).toFixed(3));
      assert.ok(Math.abs(moved.x + eyes.x) < 0.09, `${label}: head ${moved.x.toFixed(2)}, eyes ${-eyes.x}`);
      assert.ok(Math.abs(moved.y - eyes.y) < 0.12, `${label}: head drops ${moved.y.toFixed(2)}`);
      assert.ok(rig.gunMount.position.x * -peek > 0.1, `${label}: the gun comes along`);
      assert.ok(at("FootL").distanceTo(feet[0]!) < 0.05 && at("FootR").distanceTo(feet[1]!) < 0.05, `${label}: feet stay`);
    }
  }

  // Every way of moving: feet never sink, and both arms stay on the gun
  const moves: Partial<CharacterStance>[] = [{}, { isCrouching: true }];
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    for (const [speed, isCrouching] of [[5, false], [2.5, true]] as const) {
      moves.push({
        forwardSpeed: speed * Math.cos(angle),
        leftSpeed: speed * Math.sin(angle),
        isCrouching,
      });
    }
  }
  moves.push(
    { isGrounded: false, verticalSpeed: 4 },
    { isGrounded: false, verticalSpeed: -5, isCrouching: true },
    { pitch: 1.2 },
    { pitch: -1.2 }
  );
  let worstLeft = 0;
  let closest = 9;
  for (const id of Object.keys(WEAPONS) as WeaponId[]) {
    const grip = CHARACTER_GRIPS[id];
    rig.setGrip(grip);
    for (const move of moves) {
      const label = `${name}, ${id}, ${JSON.stringify(move)}`;
      run(move, 0.6);
      run(move, 0.35, () => {
        assert.ok(Math.min(at("FootL").y, at("FootR").y) > -0.01, `Feet: ${label}`);
        const right = palm("WristR").distanceTo(onGun(grip.grip));
        assert.ok(right < 0.045, `Right hand off by ${right.toFixed(3)}: ${label}`);
        worstLeft = Math.max(worstLeft, palm("WristL").distanceTo(onGun(grip.fore)));
        // Two hands share a pistol; elsewhere they must not run into each other
        if (id !== "arc_pistol") {
          const gap = handGap();
          closest = Math.min(closest, gap);
          assert.ok(gap > 0.04, `Hands ${gap.toFixed(3)} m apart: ${label}`);
        }
      });
      const aim = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.gunMount.quaternion);
      const pitch = move.pitch ?? 0;
      const wanted = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
      assert.ok(aim.angleTo(wanted) < 0.02, `The gun points where they aim: ${label}`);
    }
  }
  assert.ok(worstLeft < 0.06, `${name}'s left hand is off by ${worstLeft.toFixed(3)}`);

  // Legs swing one after the other in every direction
  for (const move of moves.slice(2, 18)) {
    run(move, 0.6);
    let widest = 0;
    run(move, 1, () => {
      widest = Math.max(
        widest,
        Math.hypot(at("FootL").x - at("FootR").x, at("FootL").z - at("FootR").z)
      );
    });
    assert.ok(
      widest > (move.isCrouching ? 0.45 : 0.6),
      `No stride, ${widest.toFixed(2)} m: ${name} ${JSON.stringify(move)}`
    );
  }

  // Jumping pulls the feet up
  run({ isGrounded: false, verticalSpeed: 4 }, 0.3);
  assert.ok(at("FootR").y > 0.25 && at("FootL").y > 0.15, "Knees up in a jump");

  // A reload takes the left hand to the belt and back
  rig.setGrip(CHARACTER_GRIPS.pulse_rifle);
  run({}, 1);
  let lowest = 9;
  for (let t = 0; t <= 1; t += 1 / 120) {
    run({ reloadProgress: t }, DT, () => (lowest = Math.min(lowest, at("WristL").y)));
  }
  assert.ok(lowest < at("Hips").y + 0.15, "The hand goes to the belt");

  // Shots and hits move the body, then it settles exactly where it was
  run({}, 1);
  rig.playShot();
  run({}, DT);
  assert.ok(at("WristR").distanceTo(idle.hand) > 0.02, "A shot throws the gun back");
  rig.playHit();
  run({}, DT * 3);
  assert.ok(at("Head").distanceTo(idle.head) > 0.05, "A hit rocks the body");

  run({ isAlive: false }, 1.5);
  assert.ok(at("Head").y < 0.6, "The dead lie down");
  assert.equal(rig.gunMount.visible, false);
  assert.equal(rig.getMuzzle(new THREE.Vector3()), false);
  run({}, 0.1);
  assert.ok(at("Head").y > 1.4, "Respawned players stand at once");

  run({}, 20 * DT + 3);
  for (const [bone, was] of [["Head", idle.head], ["LowerLegL", idle.knee], ["WristR", idle.hand]] as const) {
    const drift = at(bone).distanceTo(was);
    assert.ok(drift < 0.03, `${name}'s ${bone} drifted by ${drift.toFixed(3)}`);
  }
  rig.dispose();
  checkGlow(name, gltf.scene);
  console.log(
    `${name}: crouch ${crouched.toFixed(2)} m (hitbox ${CROUCH_HEIGHT.toFixed(2)}), left palm within ${(worstLeft * 100).toFixed(1)} cm of the gun, hands ${(closest * 100).toFixed(1)} cm apart`
  );
}
console.log("ALL CHARACTER TESTS PASSED");
