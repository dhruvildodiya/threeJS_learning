import { WEAPONS, type WeaponId } from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import * as THREE from "three";
import { createSoftTexture } from "../weapons/ImpactParticles";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { disposeObject3D } from "../engine/disposal";
import { CHARACTER_GRIPS, HELD_WEAPON_SCALE } from "./characterGrips";
import { CharacterRig, type CharacterStance } from "./CharacterRig";
import { CharacterGlow, TEAMMATE_GLOW } from "./CharacterGlow";
import { NameTag } from "./NameTag";
import {
  DEFAULT_INTERPOLATION_DELAY_MS,
  RemoteSnapshotBuffer,
  type InterpolatedRemoteState,
  type RemotePlayerDiagnostics,
} from "./RemoteSnapshotBuffer";
import { TEAMMATE_COLOR } from "./teams";

const STRIDE_METERS = 1.9;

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

type FootstepCallback = (
  position: THREE.Vector3,
  isSprinting: boolean
) => void;

export class RemotePlayer {
  readonly sessionId: string;
  private readonly scene: THREE.Scene;
  private readonly rootGroup = new THREE.Group();
  private readonly blobShadow: THREE.Mesh;
  private readonly weaponMount: THREE.Group;
  private readonly weaponModels: ReadonlyMap<string, THREE.Object3D>;
  private heldWeaponId: string | null = null;
  private strideDistance = 0;
  private isProtected = false;
  private readonly snapshotBuffer: RemoteSnapshotBuffer;
  /** Null for the stand-in shown when a model failed to load. */
  private readonly rig: CharacterRig | null = null;
  private glow: CharacterGlow | null = null;
  private nameTag: NameTag | null = null;
  private stance = STANDING;
  private reloadSeconds: number | null = null;
  private lastHealth = 0;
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
      this.rig = CharacterRig.create(model, sourceGltf.animations);
    } else {
      this.rootGroup.add(this.buildFallbackCharacter(accentColor));
    }
    this.weaponMount = this.rig?.gunMount ?? new THREE.Group();
    if (!this.rig) {
      this.weaponMount.position.set(0.16, 1.3, -0.35);
      this.weaponMount.rotation.y = Math.PI;
      this.rootGroup.add(this.weaponMount);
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

  /** For the players to shoot at, not for a line-up in the menus. */
  markAsOpponent(): void {
    this.glow ??= new CharacterGlow(this.rootGroup);
  }

  markAsTeammate(name: string): void {
    if (this.nameTag) {
      return;
    }
    this.glow ??= new CharacterGlow(this.rootGroup, TEAMMATE_GLOW);
    this.nameTag = new NameTag(name, TEAMMATE_COLOR);
    this.rootGroup.add(this.nameTag.sprite);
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
    if (snapshot.isAlive && snapshot.health < this.lastHealth) {
      this.rig?.playHit();
    }
    this.lastHealth = snapshot.health;

    const result = this.snapshotBuffer.push(snapshot, nowMs);
    if (!result.snapped) {
      return;
    }

    this.placeAt(
      snapshot.positionX,
      snapshot.positionY,
      snapshot.positionZ,
      snapshot.yaw
    );
  }

  /** Stands still outside a match, such as in the lobby line-up. */
  standAt(x: number, y: number, z: number, yaw: number, weaponId: string): void {
    this.holdWeapon(weaponId);
    this.placeAt(x, y, z, yaw);
  }

  /** Throws the gun back; false when there is no gun to fire from. */
  playShot(muzzle: THREE.Vector3): boolean {
    this.rig?.playShot();
    return this.rootGroup.visible && (this.rig?.getMuzzle(muzzle) ?? false);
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
      this.placeAt(
        interpolated.positionX,
        interpolated.positionY,
        interpolated.positionZ,
        interpolated.yaw
      );
      this.weaponMount.visible = interpolated.isAlive;
      this.glow?.setVisible(interpolated.isAlive);
      if (this.nameTag) {
        this.nameTag.sprite.visible = interpolated.isAlive;
      }
      this.stance = this.readStance(interpolated, deltaSeconds);
      this.makeFootsteps(interpolated, deltaSeconds, onFootstep);
      this.blobShadow.visible = interpolated.isGrounded;
      // Blink while spawn-protected so shooters know hits will not count.
      this.rootGroup.visible =
        !this.isProtected || Math.floor(nowMs / 90) % 2 === 0;
    }

    this.rig?.update(this.stance, deltaSeconds);
  }

  getDiagnostics(nowMs: number = performance.now()): RemotePlayerDiagnostics {
    return this.snapshotBuffer.getDiagnostics(nowMs);
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.nameTag?.dispose();
    this.snapshotBuffer.clear();
    this.rig?.dispose();
    this.scene.remove(this.rootGroup);
    // Weapon geometry is shared by all players and owned by the manager.
    this.weaponMount.clear();
    disposeObject3D(this.rootGroup);
  }

  private placeAt(x: number, y: number, z: number, yaw: number): void {
    this.rootGroup.position.set(x, y, z);
    this.rootGroup.rotation.y = yaw;
  }

  private readStance(
    state: InterpolatedRemoteState,
    deltaSeconds: number
  ): CharacterStance {
    const weapon = WEAPONS[this.heldWeaponId as WeaponId];
    this.reloadSeconds =
      state.isReloading && state.isAlive && weapon
        ? (this.reloadSeconds ?? 0) + deltaSeconds
        : null;
    const sin = Math.sin(state.yaw);
    const cos = Math.cos(state.yaw);
    return {
      forwardSpeed: -sin * state.velocityX - cos * state.velocityZ,
      leftSpeed: -cos * state.velocityX + sin * state.velocityZ,
      verticalSpeed: state.velocityY,
      pitch: state.pitch,
      isGrounded: state.isGrounded,
      isCrouching: state.isCrouching,
      peek: state.peek,
      isAlive: state.isAlive,
      reloadProgress:
        this.reloadSeconds === null
          ? null
          : Math.min(1, this.reloadSeconds / weapon.reloadTimeSeconds),
    };
  }

  private makeFootsteps(
    state: InterpolatedRemoteState,
    deltaSeconds: number,
    onFootstep: FootstepCallback | null
  ): void {
    const speed = Math.hypot(state.velocityX, state.velocityZ);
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
    this.reloadSeconds = null;
    this.rig?.setGrip(CHARACTER_GRIPS[weaponId as WeaponId] ?? null);
    this.weaponMount.clear();
    const source = this.weaponModels.get(weaponId);
    if (!source) {
      return;
    }
    const model = source.clone(true);
    model.rotation.y = -Math.PI / 2;
    model.scale.setScalar(HELD_WEAPON_SCALE);
    this.weaponMount.add(model);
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
