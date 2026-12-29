import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * First-person weapons with skinned arms and Blender animations. Built by
 * tools/blender; already in camera space, so they need no placement here.
 */
export const RIGGED_VIEW_MODELS: Readonly<Record<WeaponId, string>> = {
  pulse_rifle: "/models/viewmodels/pulse_rifle.glb",
  plasma_shotgun: "/models/viewmodels/plasma_shotgun.glb",
  rail_sniper: "/models/viewmodels/rail_sniper.glb",
  arc_pistol: "/models/viewmodels/arc_pistol.glb",
  vortex_smg: "/models/viewmodels/vortex_smg.glb",
  heavy_rifle: "/models/viewmodels/heavy_rifle.glb",
};

const CANCEL_FADE_PER_SECOND = 8;
/** A pump or bolt cycle still playing gives way when a reload starts. */
const FIRE_FADE_SECONDS = 0.12;

function findClip(gltf: GLTF, name: string): THREE.AnimationClip {
  const clip = gltf.animations.find((c) => c.name === name);
  if (!clip) {
    throw new Error(`View model has no "${name}" animation`);
  }
  return clip;
}

/** Plays idle, fire and reload for one weapon and its arms. */
export class RiggedViewModel {
  readonly root: THREE.Group;
  /** Rest positions in view model space. */
  readonly muzzle: THREE.Vector3;
  readonly sight: THREE.Vector3;
  private readonly ejectNode: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly idle: THREE.AnimationAction;
  private readonly fireAction: THREE.AnimationAction;
  private readonly reload: THREE.AnimationAction;
  private reloadWeight = 0;

  constructor(gltf: GLTF) {
    this.root = gltf.scene;
    this.root.traverse((child) => {
      // Bounds come from the bind pose, far from where the arms really are.
      child.frustumCulled = false;
    });

    this.mixer = new THREE.AnimationMixer(this.root);
    this.idle = this.mixer.clipAction(findClip(gltf, "idle")).play();
    this.reload = this.mixer.clipAction(findClip(gltf, "reload")).play();
    // Scrubbed from the game's reload progress, never by the clock.
    this.reload.timeScale = 0;
    this.reload.weight = 0;
    // Additive, so firing layers over the breathing. Cloned because clips in
    // one file can share key data, which makeClipAdditive edits in place.
    const fireClip = THREE.AnimationUtils.makeClipAdditive(
      findClip(gltf, "fire").clone()
    );
    this.fireAction = this.mixer.clipAction(fireClip);
    this.fireAction.setLoop(THREE.LoopOnce, 1);

    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    this.muzzle = this.restPosition("Muzzle");
    this.sight = this.restPosition("Sight");
    this.ejectNode = this.requireNode("Eject");
  }

  update(deltaSeconds: number, reloadProgress: number | null): void {
    if (reloadProgress !== null) {
      if (this.reloadWeight < 1) {
        this.fireAction.fadeOut(FIRE_FADE_SECONDS);
      }
      this.reloadWeight = 1;
      this.reload.time =
        THREE.MathUtils.clamp(reloadProgress, 0, 1) *
        this.reload.getClip().duration;
    } else if (this.reloadWeight > 0) {
      // A finished reload ends in the idle pose; a cancelled one eases back.
      this.reloadWeight = Math.max(
        0,
        this.reloadWeight - deltaSeconds * CANCEL_FADE_PER_SECOND
      );
    }
    this.reload.weight = this.reloadWeight;
    this.idle.weight = 1 - this.reloadWeight;
    this.mixer.update(deltaSeconds);
  }

  fire(): void {
    this.fireAction.reset().play();
  }

  /** Stops leftover motion when the weapon is put away. */
  rest(): void {
    this.fireAction.stop();
    this.reloadWeight = 0;
  }

  getEjectWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.ejectNode.getWorldPosition(out);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
  }

  private requireNode(name: string): THREE.Object3D {
    const node = this.root.getObjectByName(name);
    if (!node) {
      throw new Error(`View model has no "${name}" marker`);
    }
    return node;
  }

  private restPosition(name: string): THREE.Vector3 {
    return this.root.worldToLocal(
      this.requireNode(name).getWorldPosition(new THREE.Vector3())
    );
  }
}
