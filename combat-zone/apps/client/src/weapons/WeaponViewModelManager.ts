import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { AssetLoader } from "../engine/AssetLoader";
import { disposeObject3D } from "../engine/disposal";
import { RIGGED_VIEW_MODELS, RiggedViewModel } from "./RiggedViewModel";

export const WEAPON_OBSTRUCTION_DISTANCE = 1.05;
const OBSTRUCTION_MIN_DISTANCE = 0.35;

/** How far aiming brings a weapon towards the eye, in metres. */
const ADS_PULL = 0.05;
/** How far the gun tips over in a full lean, in radians. */
const PEEK_TILT = 0.2;
/** Where a stand-in box sits when a model cannot be loaded. */
const PLACEHOLDER_POSITION = new THREE.Vector3(0.28, -0.24, -0.48);
const PLACEHOLDER_SCALE = 0.36;

/** Star of flame around the barrel plus a tongue of fire along it. */
function createMuzzleFlashGeometry(): THREE.BufferGeometry {
  const star = new THREE.Shape();
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2;
    const radius = i % 2 === 0 ? 0.045 + (i % 4) * 0.022 : 0.02;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) {
      star.moveTo(x, y);
    } else {
      star.lineTo(x, y);
    }
  }
  const tongue = new THREE.ConeGeometry(0.026, 0.17, 7, 1, true);
  tongue.rotateX(-Math.PI / 2);
  tongue.translate(0, 0, -0.085);
  const parts = [new THREE.ShapeGeometry(star), tongue];
  const merged = mergeGeometries(parts);
  for (const part of parts) {
    part.dispose();
  }
  return merged;
}

export class WeaponViewModelManager {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly assetLoader: AssetLoader;
  /** Makes up for the player's FOV; see FirstPersonCamera.getViewModelScale. */
  private readonly lens = new THREE.Group();
  private readonly rootGroup: THREE.Group;
  private readonly muzzleFlashMesh: THREE.Mesh;
  private readonly muzzleFlashLight: THREE.PointLight;
  private readonly weaponSlots = new Map<WeaponId, THREE.Group>();
  private readonly weaponAdsOffsets = new Map<WeaponId, THREE.Vector3>();
  private readonly riggedModels = new Map<WeaponId, RiggedViewModel>();
  private abortController: AbortController | null = null;
  private equippedId: WeaponId | null = null;
  private currentObstruction = 0;
  private adsProgress = 0;
  private switchProgress = 0;
  private modeVisible = true;
  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private muzzleFlashRemaining = 0;
  private bobAmount = 0;
  private bobPhase = 0;
  private isDisposed = false;

  constructor(
    camera: THREE.PerspectiveCamera,
    assetLoader: AssetLoader = new AssetLoader()
  ) {
    this.camera = camera;
    this.assetLoader = assetLoader;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = "WeaponViewModelRoot";

    const flashGeo = createMuzzleFlashGeometry();
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlashMesh.position.set(0.28, -0.19, -0.82);
    this.muzzleFlashMesh.visible = false;

    this.muzzleFlashLight = new THREE.PointLight(0xfbbf24, 0, 4.5, 2);
    this.muzzleFlashLight.position.set(0.28, -0.19, -0.85);

    this.rootGroup.add(this.muzzleFlashMesh, this.muzzleFlashLight);
    this.lens.add(this.rootGroup);
    this.camera.add(this.lens);
  }

  async loadWeapons(initialEquippedId: WeaponId | null): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    this.equippedId = initialEquippedId;
    this.cancelPendingLoads();

    const controller = new AbortController();
    this.abortController = controller;

    await Promise.all(
      (Object.keys(RIGGED_VIEW_MODELS) as WeaponId[]).map((weaponId) =>
        this.loadWeapon(weaponId, controller.signal)
      )
    );

    if (this.abortController === controller) {
      this.abortController = null;
    }
  }

  setEquippedWeapon(weaponId: WeaponId | null): void {
    if (this.equippedId !== weaponId) {
      this.switchProgress = 1;
      this.adsProgress = 0;
      this.recoilKickZ = 0;
      this.recoilKickPitch = 0;
      if (this.equippedId) {
        this.riggedModels.get(this.equippedId)?.rest();
      }
    }
    this.equippedId = weaponId;
    for (const [id, group] of this.weaponSlots) {
      group.visible = id === weaponId;
    }
    this.placeMuzzleFlash();
  }

  private placeMuzzleFlash(): void {
    const rigged = this.equippedId
      ? this.riggedModels.get(this.equippedId)
      : undefined;
    if (rigged) {
      this.muzzleFlashMesh.position.copy(rigged.muzzle);
      this.muzzleFlashLight.position.copy(rigged.muzzle);
    }
  }

  /** World position of the ejection port, or null while no weapon is shown. */
  getEjectWorldPosition(out: THREE.Vector3): THREE.Vector3 | null {
    const rigged = this.equippedId
      ? this.riggedModels.get(this.equippedId)
      : undefined;
    return rigged && this.rootGroup.visible
      ? rigged.getEjectWorldPosition(out)
      : null;
  }

  setLensScale(scale: number): void {
    this.lens.scale.set(1, 1, scale);
  }

  /** Tips the gun around the middle of the screen, so its sight stays there. */
  setPeek(peek: number): void {
    this.lens.rotation.z = -PEEK_TILT * peek;
  }

  isSwitching(): boolean {
    return this.switchProgress > 0.1;
  }

  setVisible(visible: boolean): void {
    this.modeVisible = visible;
    this.rootGroup.visible = visible;
  }

  /** Walk/sprint sway; the phase advances with distance so it matches footsteps. */
  setMovement(speed: number, isGrounded: boolean, deltaSeconds: number): void {
    const target = isGrounded ? Math.min(1, speed / 7) : 0;
    this.bobAmount +=
      (target - this.bobAmount) * Math.min(1, deltaSeconds * 10);
    this.bobPhase += speed * deltaSeconds * 1.75;
  }

  updateObstruction(
    distanceToObstacle: number | null,
    deltaSeconds: number,
    isAiming = false,
    reloadProgress: number | null = null
  ): void {
    if (this.isDisposed) {
      return;
    }

    let targetFactor = 0;
    if (
      distanceToObstacle !== null &&
      distanceToObstacle < WEAPON_OBSTRUCTION_DISTANCE
    ) {
      const range = WEAPON_OBSTRUCTION_DISTANCE - OBSTRUCTION_MIN_DISTANCE;
      targetFactor = THREE.MathUtils.clamp(
        (WEAPON_OBSTRUCTION_DISTANCE - distanceToObstacle) / range,
        0,
        1
      );
    }

    const blend = Math.min(1, Math.max(0, deltaSeconds) * 16);
    this.currentObstruction +=
      (targetFactor - this.currentObstruction) * blend;

    const targetAds =
      isAiming && reloadProgress === null && this.switchProgress <= 0.1 ? 1 : 0;
    this.adsProgress +=
      (targetAds - this.adsProgress) * Math.min(1, Math.max(0, deltaSeconds) * 14);

    if (this.switchProgress > 0) {
      this.switchProgress = Math.max(0, this.switchProgress - deltaSeconds * 4.5);
    }

    const recoilDecay = Math.min(1, Math.max(0, deltaSeconds) * 14);
    this.recoilKickZ += (0 - this.recoilKickZ) * recoilDecay;
    this.recoilKickPitch += (0 - this.recoilKickPitch) * recoilDecay;

    if (this.muzzleFlashRemaining > 0) {
      this.muzzleFlashRemaining -= deltaSeconds;
      if (this.muzzleFlashRemaining <= 0) {
        this.muzzleFlashRemaining = 0;
        this.muzzleFlashMesh.visible = false;
        this.muzzleFlashLight.intensity = 0;
      }
    }

    if (this.equippedId) {
      this.riggedModels.get(this.equippedId)?.update(deltaSeconds, reloadProgress);
    }

    const hideForSniperScope =
      this.equippedId === "rail_sniper" && this.adsProgress > 0.75;
    this.rootGroup.visible = this.modeVisible && !hideForSniperScope;

    this.rootGroup.rotation.set(
      this.currentObstruction * 0.85 +
        this.recoilKickPitch -
        this.switchProgress * 0.35,
      0,
      this.switchProgress * 0.18
    );
    const adsOffset = this.equippedId
      ? this.weaponAdsOffsets.get(this.equippedId)
      : undefined;
    const adsX = adsOffset ? adsOffset.x * this.adsProgress : this.adsProgress * -0.24;
    const adsY = adsOffset ? adsOffset.y * this.adsProgress : this.adsProgress * 0.06;
    const adsZ = adsOffset ? adsOffset.z * this.adsProgress : this.adsProgress * 0.1;

    const bob = this.bobAmount * (1 - this.adsProgress * 0.85);
    const bobX = Math.cos(this.bobPhase) * 0.014 * bob;
    const bobY = -Math.abs(Math.sin(this.bobPhase)) * 0.018 * bob;

    this.rootGroup.position.set(
      adsX + bobX,
      this.currentObstruction * -0.06 +
        adsY +
        bobY -
        this.switchProgress * 0.16,
      this.currentObstruction * 0.18 +
        adsZ +
        this.recoilKickZ +
        this.switchProgress * 0.06
    );
  }

  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.rootGroup.updateMatrixWorld(true);
    return this.muzzleFlashMesh.getWorldPosition(out);
  }

  triggerFireFeedback(recoilPitch: number): void {
    if (this.isDisposed) {
      return;
    }
    if (this.equippedId) {
      this.riggedModels.get(this.equippedId)?.fire();
    }
    this.recoilKickZ = Math.min(0.12, this.recoilKickZ + 0.045);
    this.recoilKickPitch = Math.min(0.22, this.recoilKickPitch + recoilPitch * 2.2);

    this.muzzleFlashRemaining = 0.045;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
    this.muzzleFlashMesh.scale.setScalar(
      // Smaller while aiming so it does not hide the target.
      (0.8 + Math.random() * 0.5) * (1 - this.adsProgress * 0.55)
    );
    this.muzzleFlashLight.intensity = 3.5;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.cancelPendingLoads();

    this.camera.remove(this.lens);
    for (const rigged of this.riggedModels.values()) {
      rigged.dispose();
    }
    this.riggedModels.clear();
    disposeObject3D(this.rootGroup);
    this.weaponSlots.clear();
    this.weaponAdsOffsets.clear();
  }

  private async loadWeapon(
    weaponId: WeaponId,
    signal: AbortSignal
  ): Promise<void> {
    const url = RIGGED_VIEW_MODELS[weaponId];
    const slot = new THREE.Group();
    slot.name = `ViewModel_${weaponId}`;
    try {
      const gltf = await this.assetLoader.loadGLTF(url, signal);
      if (this.isDisposed || signal.aborted) {
        disposeObject3D(gltf.scene);
        return;
      }
      const rigged = new RiggedViewModel(gltf);
      slot.add(rigged.root);
      this.riggedModels.set(weaponId, rigged);
      this.weaponAdsOffsets.set(
        weaponId,
        new THREE.Vector3(-rigged.sight.x, -rigged.sight.y, ADS_PULL)
      );
    } catch (error) {
      if (this.isDisposed || signal.aborted) {
        return;
      }
      const reason = error instanceof Error ? error.message : "Unknown error";
      console.warn(
        `[WeaponViewModelManager] Failed to load ${url} (${reason}). Using placeholder for ${weaponId}.`
      );
      const placeholder = this.buildPlaceholderMesh(weaponId);
      placeholder.position.copy(PLACEHOLDER_POSITION);
      placeholder.rotation.y = Math.PI / 2;
      placeholder.scale.setScalar(PLACEHOLDER_SCALE);
      slot.add(placeholder);
    }
    slot.visible = weaponId === this.equippedId;
    this.weaponSlots.set(weaponId, slot);
    this.rootGroup.add(slot);
    this.placeMuzzleFlash();
  }

  private buildPlaceholderMesh(weaponId: WeaponId): THREE.Group {
    const group = new THREE.Group();
    const colorMap: Record<WeaponId, number> = {
      pulse_rifle: 0x38bdf8,
      plasma_shotgun: 0xf97316,
      rail_sniper: 0xe879f9,
      arc_pistol: 0x22c55e,
      vortex_smg: 0xfacc15,
      heavy_rifle: 0xef4444,
    };

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.22, 0.14),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.45,
        metalness: 0.6,
      })
    );
    const accent = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.06, 0.16),
      new THREE.MeshStandardMaterial({
        color: colorMap[weaponId],
        emissive: colorMap[weaponId],
        emissiveIntensity: 1.2,
      })
    );
    accent.position.y = 0.08;
    group.add(body, accent);
    return group;
  }

  private cancelPendingLoads(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }
}
