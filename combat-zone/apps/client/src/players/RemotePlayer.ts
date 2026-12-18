import type { PlayerStateSnapshot } from "@combat-zone/shared";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { disposeObject3D } from "../engine/disposal";

type AnimKey = "idle" | "walk" | "run" | "death";

export class RemotePlayer {
  readonly sessionId: string;
  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<AnimKey, THREE.AnimationAction>();
  private currentAnim: AnimKey | null = null;
  private targetScaleY = 1.0;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    sessionId: string,
    accentColor: number,
    sourceGltf: GLTF | null
  ) {
    this.scene = scene;
    this.sessionId = sessionId;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = `RemotePlayer_${sessionId}`;

    if (sourceGltf) {
      const model = SkeletonUtils.clone(sourceGltf.scene);
      model.rotation.y = Math.PI;
      model.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = false;
          child.receiveShadow = true;
          if (Array.isArray(child.material)) {
            child.material = child.material.map((m) =>
              this.tintMaterial(m, accentColor)
            );
          } else if (child.material) {
            child.material = this.tintMaterial(child.material, accentColor);
          }
        }
      });

      this.rootGroup.add(model);

      if (sourceGltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(model);
        this.bindAnimations(sourceGltf.animations);
        this.playAnimation("idle");
      }
    } else {
      this.rootGroup.add(this.buildFallbackCharacter(accentColor));
    }

    const indicator = new THREE.Mesh(
      new THREE.RingGeometry(0.16, 0.22, 16),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        side: THREE.DoubleSide,
      })
    );
    indicator.rotation.x = -Math.PI / 2;
    indicator.position.y = 0.03;
    this.rootGroup.add(indicator);

    this.scene.add(this.rootGroup);
  }

  applySnapshot(snapshot: PlayerStateSnapshot): void {
    if (this.isDisposed) {
      return;
    }

    this.rootGroup.position.set(
      snapshot.positionX,
      snapshot.positionY,
      snapshot.positionZ
    );
    this.rootGroup.rotation.y = snapshot.yaw;
    this.rootGroup.visible = snapshot.isAlive;
    this.targetScaleY = snapshot.isCrouching ? 0.72 : 1.0;

    if (!snapshot.isAlive) {
      this.playAnimation("death");
    } else if (snapshot.isSprinting) {
      this.playAnimation("run");
    } else if (snapshot.isMoving) {
      this.playAnimation("walk");
    } else {
      this.playAnimation("idle");
    }
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }
    this.mixer?.update(deltaSeconds);

    const diffY = this.targetScaleY - this.rootGroup.scale.y;
    if (Math.abs(diffY) > 0.005) {
      this.rootGroup.scale.y += diffY * Math.min(1, deltaSeconds * 14);
    } else {
      this.rootGroup.scale.y = this.targetScaleY;
    }
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.mixer?.stopAllAction();
    this.actions.clear();
    this.scene.remove(this.rootGroup);
    disposeObject3D(this.rootGroup);
  }

  private bindAnimations(clips: readonly THREE.AnimationClip[]): void {
    if (!this.mixer) {
      return;
    }
    const findClip = (names: readonly string[]) => {
      for (const name of names) {
        const found = clips.find((c) => c.name === name);
        if (found) {
          return found;
        }
      }
      return undefined;
    };

    const idleClip = findClip(["Idle_Gun", "Idle", "Idle_Neutral"]);
    const walkClip = findClip(["Walk"]);
    const runClip = findClip(["Run_Shoot", "Run"]);
    const deathClip = findClip(["Death"]);

    if (idleClip) {
      this.actions.set("idle", this.mixer.clipAction(idleClip));
    }
    if (walkClip) {
      this.actions.set("walk", this.mixer.clipAction(walkClip));
    }
    if (runClip) {
      this.actions.set("run", this.mixer.clipAction(runClip));
    }
    if (deathClip) {
      const action = this.mixer.clipAction(deathClip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.actions.set("death", action);
    }
  }

  private playAnimation(key: AnimKey): void {
    if (this.currentAnim === key) {
      return;
    }
    const nextAction =
      this.actions.get(key) ?? this.actions.get("idle") ?? null;
    if (!nextAction) {
      return;
    }

    const prevAction = this.currentAnim
      ? this.actions.get(this.currentAnim)
      : null;

    nextAction.reset().play();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, 0.16, true);
    }
    this.currentAnim = key;
  }

  private tintMaterial(
    material: THREE.Material,
    accentColor: number
  ): THREE.Material {
    const cloned = material.clone();
    if (cloned instanceof THREE.MeshStandardMaterial) {
      cloned.emissive.setHex(accentColor);
      cloned.emissiveIntensity = 0.08;
    }
    return cloned;
  }

  private buildFallbackCharacter(accentColor: number): THREE.Group {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.5,
      metalness: 0.4,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.8,
    });

    const torso = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.8, 0.3),
      bodyMat
    );
    torso.position.y = 1.05;

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.32, 0.32),
      accentMat
    );
    head.position.y = 1.65;

    const legs = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.65, 0.25),
      bodyMat
    );
    legs.position.y = 0.325;

    group.add(legs, torso, head);
    return group;
  }
}
