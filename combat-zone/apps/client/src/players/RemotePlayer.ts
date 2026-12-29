import type { PlayerStateSnapshot } from "@combat-zone/shared";
import * as THREE from "three";
import { createSoftTexture } from "../weapons/ImpactParticles";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { disposeObject3D } from "../engine/disposal";
import {
  DEFAULT_INTERPOLATION_DELAY_MS,
  RemoteSnapshotBuffer,
  type InterpolatedRemoteState,
  type RemotePlayerDiagnostics,
} from "./RemoteSnapshotBuffer";

type AnimKey = "idle" | "run" | "death";

const STRIDE_METERS = 1.9;
/** The Run_Shoot clip covers roughly this much ground per second. */
const RUN_CLIP_SPEED = 5.5;

const HELD_WEAPON_SCALE = 0.36;

type FootstepCallback = (
  position: THREE.Vector3,
  isSprinting: boolean
) => void;

export class RemotePlayer {
  readonly sessionId: string;
  private readonly scene: THREE.Scene;
  private readonly rootGroup = new THREE.Group();
  private readonly blobShadow: THREE.Mesh;
  private readonly weaponMount = new THREE.Group();
  private readonly weaponModels: ReadonlyMap<string, THREE.Object3D>;
  private readonly handPosition = new THREE.Vector3();
  private handBone: THREE.Object3D | null = null;
  private heldWeaponId: string | null = null;
  private strideDistance = 0;
  private isProtected = false;
  private readonly snapshotBuffer: RemoteSnapshotBuffer;
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<AnimKey, THREE.AnimationAction>();
  private currentAnim: AnimKey | null = null;
  private targetScaleY = 1.0;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    sessionId: string,
    accentColor: number,
    sourceGltf: GLTF | null,
    weaponModels: ReadonlyMap<string, THREE.Object3D>,
    interpolationDelayMs: number = DEFAULT_INTERPOLATION_DELAY_MS
  ) {
    this.scene = scene;
    this.weaponModels = weaponModels;
    this.weaponMount.name = "HeldWeapon";
    this.weaponMount.position.set(0.16, 1.3, -0.35);
    this.rootGroup.add(this.weaponMount);
    this.sessionId = sessionId;
    this.snapshotBuffer = new RemoteSnapshotBuffer(interpolationDelayMs);

    this.rootGroup.name = `RemotePlayer_${sessionId}`;

    if (sourceGltf) {
      const model = SkeletonUtils.clone(sourceGltf.scene);
      model.rotation.y = Math.PI;
      model.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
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
      this.handBone = model.getObjectByName("WristR") ?? null;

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

    this.blobShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 1.25),
      new THREE.MeshBasicMaterial({
        map: createSoftTexture([
          [0, "rgba(0,0,0,0.75)"],
          [0.45, "rgba(0,0,0,0.42)"],
          [1, "rgba(0,0,0,0)"],
        ]),
        transparent: true,
        depthWrite: false,
      })
    );
    this.blobShadow.rotation.x = -Math.PI / 2;
    this.blobShadow.position.y = 0.02;
    this.rootGroup.add(this.blobShadow);

    this.scene.add(this.rootGroup);
  }

  setInterpolationDelay(delayMs: number): void {
    this.snapshotBuffer.setDelay(delayMs);
  }

  applySnapshot(
    snapshot: PlayerStateSnapshot,
    nowMs: number = performance.now()
  ): void {
    if (this.isDisposed) {
      return;
    }

    this.holdWeapon(snapshot.equippedWeaponId);
    this.isProtected = snapshot.isSpawnProtected;

    const result = this.snapshotBuffer.push(snapshot, nowMs);
    if (!result.snapped) {
      return;
    }

    this.applyVisualState(
      snapshot.positionX,
      snapshot.positionY,
      snapshot.positionZ,
      snapshot.yaw,
      snapshot.isAlive,
      snapshot.isCrouching,
      snapshot.isSprinting,
      snapshot.isMoving,
      true
    );
  }

  /** Stands still outside a match, such as in the lobby line-up. */
  standAt(x: number, y: number, z: number, yaw: number, weaponId: string): void {
    this.holdWeapon(weaponId);
    this.rootGroup.position.set(x, y, z);
    this.rootGroup.rotation.y = yaw;
  }

  update(
    deltaSeconds: number,
    nowMs: number = performance.now(),
    onFootstep: FootstepCallback | null = null
  ): void {
    if (this.isDisposed) {
      return;
    }

    const interpolated = this.snapshotBuffer.sample(nowMs);
    if (interpolated) {
      this.applyVisualState(
        interpolated.positionX,
        interpolated.positionY,
        interpolated.positionZ,
        interpolated.yaw,
        interpolated.isAlive,
        interpolated.isCrouching,
        interpolated.isSprinting,
        interpolated.isMoving,
        false
      );
      this.weaponMount.rotation.x = interpolated.pitch;
      this.updateLocomotion(interpolated, deltaSeconds, onFootstep);
      this.blobShadow.visible = interpolated.isGrounded;
      // Blink while spawn-protected so shooters know hits will not count.
      this.rootGroup.visible =
        !this.isProtected || Math.floor(nowMs / 90) % 2 === 0;
    }

    this.mixer?.update(deltaSeconds);
    if (this.handBone) {
      this.handBone.getWorldPosition(this.handPosition);
      this.weaponMount.position.copy(
        this.rootGroup.worldToLocal(this.handPosition)
      );
    }

    const diffY = this.targetScaleY - this.rootGroup.scale.y;
    if (Math.abs(diffY) > 0.005) {
      this.rootGroup.scale.y += diffY * Math.min(1, deltaSeconds * 14);
    } else {
      this.rootGroup.scale.y = this.targetScaleY;
    }
  }

  getDiagnostics(nowMs: number = performance.now()): RemotePlayerDiagnostics {
    return this.snapshotBuffer.getDiagnostics(nowMs);
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.snapshotBuffer.clear();
    this.mixer?.stopAllAction();
    this.actions.clear();
    this.scene.remove(this.rootGroup);
    // Weapon geometry is shared by all players and owned by the manager.
    this.weaponMount.clear();
    disposeObject3D(this.rootGroup);
  }

  private applyVisualState(
    positionX: number,
    positionY: number,
    positionZ: number,
    yaw: number,
    isAlive: boolean,
    isCrouching: boolean,
    isSprinting: boolean,
    isMoving: boolean,
    snapScale: boolean
  ): void {
    this.rootGroup.position.set(positionX, positionY, positionZ);
    this.rootGroup.rotation.y = yaw;
    this.weaponMount.visible = isAlive;
    this.targetScaleY = isCrouching ? 0.72 : 1.0;

    if (snapScale) {
      this.rootGroup.scale.y = this.targetScaleY;
    }

    if (!isAlive) {
      this.playAnimation("death");
    } else if (isMoving || isSprinting) {
      this.playAnimation("run");
    } else {
      this.playAnimation("idle");
    }
  }

  private updateLocomotion(
    state: InterpolatedRemoteState,
    deltaSeconds: number,
    onFootstep: FootstepCallback | null
  ): void {
    const speed = Math.hypot(state.velocityX, state.velocityZ);
    // Backpedalling plays the run cycle in reverse.
    const forward =
      -Math.sin(state.yaw) * state.velocityX -
      Math.cos(state.yaw) * state.velocityZ;
    const direction = forward < -0.5 ? -1 : 1;
    this.actions
      .get("run")
      ?.setEffectiveTimeScale(
        direction * Math.max(0.45, speed / RUN_CLIP_SPEED)
      );

    // Crouch-walking is silent, so sneaking up on someone works.
    if (!state.isAlive || !state.isGrounded || state.isCrouching || speed < 1) {
      this.strideDistance = 0;
      return;
    }
    this.strideDistance += speed * deltaSeconds;
    if (this.strideDistance >= STRIDE_METERS) {
      this.strideDistance = 0;
      onFootstep?.(this.rootGroup.position, state.isSprinting);
    }
  }

  private holdWeapon(weaponId: string): void {
    if (this.heldWeaponId === weaponId) {
      return;
    }
    this.heldWeaponId = weaponId;
    this.weaponMount.clear();
    const source = this.weaponModels.get(weaponId);
    if (!source) {
      return;
    }
    const model = source.clone(true);
    model.rotation.y = Math.PI / 2;
    model.scale.setScalar(HELD_WEAPON_SCALE);
    this.weaponMount.add(model);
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

    const idleClip = findClip(["Idle_Gun_Pointing", "Idle_Gun", "Idle"]);
    const runClip = findClip(["Run_Shoot", "Run"]);
    const deathClip = findClip(["Death"]);

    if (idleClip) {
      this.actions.set("idle", this.mixer.clipAction(idleClip));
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
    _accentColor: number
  ): THREE.Material {
    const cloned = material.clone();
    cloned.transparent = false;
    cloned.opacity = 1;
    cloned.depthWrite = true;
    cloned.depthTest = true;
    cloned.side = THREE.FrontSide;
    if (cloned instanceof THREE.MeshStandardMaterial) {
      cloned.emissive.setHex(0x000000);
      cloned.emissiveIntensity = 0;
      cloned.roughness = Math.max(cloned.roughness, 0.45);
    }
    cloned.needsUpdate = true;
    return cloned;
  }

  private buildFallbackCharacter(accentColor: number): THREE.Group {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.35,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.45,
      metalness: 0.2,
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
