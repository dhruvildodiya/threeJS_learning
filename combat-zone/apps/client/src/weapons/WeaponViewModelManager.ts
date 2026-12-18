import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";
import { AssetLoader } from "../engine/AssetLoader";
import { disposeObject3D } from "../engine/disposal";

export const WEAPON_OBSTRUCTION_DISTANCE = 1.05;
const OBSTRUCTION_MIN_DISTANCE = 0.35;

export interface WeaponViewTransform {
  readonly modelUrl: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly scale: number;
}

export const WEAPON_VIEW_CONFIGS: Readonly<
  Record<WeaponId, WeaponViewTransform>
> = {
  pulse_rifle: {
    modelUrl: "/models/weapons/AR_1.gltf",
    position: [0.28, -0.24, -0.48],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.36,
  },
  plasma_shotgun: {
    modelUrl: "/models/weapons/SMG_2.gltf",
    position: [0.3, -0.25, -0.44],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.38,
  },
  rail_sniper: {
    modelUrl: "/models/weapons/Sniper_1.gltf",
    position: [0.28, -0.24, -0.52],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.35,
  },
  arc_pistol: {
    modelUrl: "/models/weapons/Pistol_1.gltf",
    position: [0.26, -0.22, -0.42],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.34,
  },
  vortex_smg: {
    modelUrl: "/models/weapons/SMG_1.gltf",
    position: [0.28, -0.24, -0.45],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.37,
  },
  heavy_rifle: {
    modelUrl: "/models/weapons/AR_4.gltf",
    position: [0.29, -0.25, -0.5],
    rotation: [0, Math.PI / 2, 0],
    scale: 0.36,
  },
} as const;

export class WeaponViewModelManager {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly assetLoader: AssetLoader;
  private readonly rootGroup: THREE.Group;
  private readonly muzzleFlashMesh: THREE.Mesh;
  private readonly muzzleFlashLight: THREE.PointLight;
  private readonly weaponSlots = new Map<WeaponId, THREE.Group>();
  private readonly weaponAdsOffsets = new Map<WeaponId, THREE.Vector3>();
  private readonly weaponMagazines = new Map<
    WeaponId,
    { node: THREE.Object3D; basePosition: THREE.Vector3 }
  >();
  private abortController: AbortController | null = null;
  private equippedId: WeaponId | null = null;
  private currentObstruction = 0;
  private adsProgress = 0;
  private switchProgress = 0;
  private modeVisible = true;
  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private muzzleFlashRemaining = 0;
  private isDisposed = false;

  constructor(
    camera: THREE.PerspectiveCamera,
    assetLoader: AssetLoader = new AssetLoader()
  ) {
    this.camera = camera;
    this.assetLoader = assetLoader;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = "WeaponViewModelRoot";

    const flashGeo = new THREE.OctahedronGeometry(0.055, 0);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlashMesh.position.set(0.28, -0.19, -0.82);
    this.muzzleFlashMesh.visible = false;

    this.muzzleFlashLight = new THREE.PointLight(0xfbbf24, 0, 4.5, 2);
    this.muzzleFlashLight.position.set(0.28, -0.19, -0.85);

    this.rootGroup.add(this.muzzleFlashMesh, this.muzzleFlashLight);
    this.camera.add(this.rootGroup);
  }

  async loadWeapons(initialEquippedId: WeaponId | null): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    this.equippedId = initialEquippedId;
    this.cancelPendingLoads();

    const controller = new AbortController();
    this.abortController = controller;

    const entries = Object.entries(WEAPON_VIEW_CONFIGS) as [
      WeaponId,
      WeaponViewTransform,
    ][];

    await Promise.all(
      entries.map(([weaponId, config]) =>
        this.loadSingleWeapon(weaponId, config, controller.signal)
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
    }
    this.equippedId = weaponId;
    for (const [id, group] of this.weaponSlots) {
      group.visible = id === weaponId;
    }
  }

  isSwitching(): boolean {
    return this.switchProgress > 0.1;
  }

  setVisible(visible: boolean): void {
    this.modeVisible = visible;
    this.rootGroup.visible = visible;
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

    let reloadWeight = 0;
    let reloadInsertBump = 0;
    let magDropOffset = 0;
    let magVisible = true;
    if (reloadProgress !== null) {
      if (reloadProgress < 0.2) {
        reloadWeight = reloadProgress / 0.2;
      } else if (reloadProgress > 0.8) {
        reloadWeight = Math.max(0, (1 - reloadProgress) / 0.2);
      } else {
        reloadWeight = 1;
      }

      if (reloadProgress >= 0.15 && reloadProgress < 0.45) {
        const t = (reloadProgress - 0.15) / 0.3;
        magDropOffset = -0.38 * t;
      } else if (reloadProgress >= 0.45 && reloadProgress < 0.55) {
        magDropOffset = -0.38;
        magVisible = false;
      } else if (reloadProgress >= 0.55 && reloadProgress <= 0.78) {
        const t = (reloadProgress - 0.55) / 0.23;
        magDropOffset = -0.38 * (1 - t);
      }

      if (reloadProgress >= 0.72 && reloadProgress <= 0.85) {
        const localT = (reloadProgress - 0.72) / 0.13;
        reloadInsertBump = Math.sin(localT * Math.PI) * 0.045;
      }
    }

    if (this.equippedId) {
      const mag = this.weaponMagazines.get(this.equippedId);
      if (mag) {
        mag.node.visible = magVisible;
        mag.node.position.set(
          mag.basePosition.x,
          mag.basePosition.y + magDropOffset,
          mag.basePosition.z
        );
      }
    }

    const hideForSniperScope =
      this.equippedId === "rail_sniper" && this.adsProgress > 0.75;
    this.rootGroup.visible = this.modeVisible && !hideForSniperScope;

    this.rootGroup.rotation.set(
      this.currentObstruction * 0.85 +
        this.recoilKickPitch +
        reloadWeight * 0.18 -
        this.switchProgress * 0.35,
      reloadWeight * 0.22,
      reloadWeight * 0.28 + this.switchProgress * 0.18
    );
    const adsOffset = this.equippedId
      ? this.weaponAdsOffsets.get(this.equippedId)
      : undefined;
    const adsX = adsOffset ? adsOffset.x * this.adsProgress : this.adsProgress * -0.24;
    const adsY = adsOffset ? adsOffset.y * this.adsProgress : this.adsProgress * 0.06;
    const adsZ = adsOffset ? adsOffset.z * this.adsProgress : this.adsProgress * 0.1;

    this.rootGroup.position.set(
      adsX - reloadWeight * 0.08,
      this.currentObstruction * -0.06 +
        adsY -
        reloadWeight * 0.03 +
        reloadInsertBump -
        this.switchProgress * 0.16,
      this.currentObstruction * 0.18 +
        adsZ +
        this.recoilKickZ +
        reloadWeight * 0.04 +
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
    this.recoilKickZ = Math.min(0.12, this.recoilKickZ + 0.045);
    this.recoilKickPitch = Math.min(0.22, this.recoilKickPitch + recoilPitch * 2.2);

    this.muzzleFlashRemaining = 0.045;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
    this.muzzleFlashMesh.scale.setScalar(0.85 + Math.random() * 0.45);
    this.muzzleFlashLight.intensity = 3.5;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.cancelPendingLoads();

    this.camera.remove(this.rootGroup);
    disposeObject3D(this.rootGroup);
    this.weaponSlots.clear();
    this.weaponAdsOffsets.clear();
    this.weaponMagazines.clear();
  }

  private async loadSingleWeapon(
    weaponId: WeaponId,
    config: WeaponViewTransform,
    signal: AbortSignal
  ): Promise<void> {
    const slotGroup = new THREE.Group();
    slotGroup.name = `ViewModel_${weaponId}`;
    slotGroup.position.set(...config.position);
    slotGroup.rotation.set(...config.rotation);
    slotGroup.scale.setScalar(config.scale);
    slotGroup.visible = weaponId === this.equippedId;

    try {
      const gltf = await this.assetLoader.loadGLTF(config.modelUrl, signal);
      if (this.isDisposed || signal.aborted) {
        disposeObject3D(gltf.scene);
        return;
      }

      gltf.scene.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = false;
          child.receiveShadow = false;
        }
        if (
          child.name.toLowerCase().includes("mag") &&
          !this.weaponMagazines.has(weaponId)
        ) {
          this.weaponMagazines.set(weaponId, {
            node: child,
            basePosition: child.position.clone(),
          });
        }
      });

      slotGroup.add(gltf.scene);

      const bounds = new THREE.Box3().setFromObject(gltf.scene);
      const optic = this.buildOpticAttachment(weaponId, bounds);
      if (optic) {
        slotGroup.add(optic);
        const sightTarget = optic.userData.sightWorldOffset as
          | THREE.Vector3
          | undefined;
        if (sightTarget) {
          slotGroup.updateMatrixWorld(true);
          const inSlotSpace = sightTarget.clone().applyEuler(slotGroup.rotation).multiplyScalar(config.scale);
          this.weaponAdsOffsets.set(
            weaponId,
            new THREE.Vector3(
              -(config.position[0] + inSlotSpace.x),
              -(config.position[1] + inSlotSpace.y),
              0.12
            )
          );
        }
      }
    } catch (error) {
      if (
        this.isDisposed ||
        signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }

      const reason =
        error instanceof Error ? error.message : "Unknown loading error";
      console.warn(
        `[WeaponViewModelManager] Failed to load ${config.modelUrl} (${reason}). Using placeholder for ${weaponId}.`
      );
      slotGroup.add(this.buildPlaceholderMesh(weaponId));
    }

    if (this.isDisposed || signal.aborted) {
      disposeObject3D(slotGroup);
      return;
    }

    this.weaponSlots.set(weaponId, slotGroup);
    this.rootGroup.add(slotGroup);
    slotGroup.visible = weaponId === this.equippedId;
  }

  private buildOpticAttachment(
    weaponId: WeaponId,
    modelBounds: THREE.Box3
  ): THREE.Group | null {
    if (weaponId === "plasma_shotgun" || weaponId === "arc_pistol") {
      return null;
    }

    const center = new THREE.Vector3();
    modelBounds.getCenter(center);
    const mountY = modelBounds.max.y - 0.045;

    const opticGroup = new THREE.Group();
    opticGroup.name = `Optic_${weaponId}`;
    opticGroup.position.set(center.x, mountY, center.z);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.35,
      metalness: 0.75,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.45,
      metalness: 0.65,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      roughness: 0.4,
      metalness: 0.4,
    });
    const lensMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const reticleMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    if (weaponId === "rail_sniper") {
      const mount = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.1, 0.06),
        bodyMat
      );
      mount.position.y = 0.04;

      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.72, 16),
        bodyMat
      );
      tube.rotation.z = Math.PI / 2;
      tube.position.y = 0.115;

      const frontBell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.072, 0.058, 0.14, 16),
        bodyMat
      );
      frontBell.rotation.z = Math.PI / 2;
      frontBell.position.set(-0.36, 0.115, 0);

      const rearLens = new THREE.Mesh(
        new THREE.CircleGeometry(0.046, 16),
        lensMat
      );
      rearLens.rotation.y = Math.PI / 2;
      rearLens.position.set(0.362, 0.115, 0);

      opticGroup.add(mount, tube, frontBell, rearLens);
      return opticGroup;
    }

    // Sleek curved reflex / holographic sight for rifles and SMG
    const railClamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.05, 0.145),
      accentMat
    );
    railClamp.position.y = 0.02;

    const railTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.012, 0.152),
      trimMat
    );
    railTrim.position.y = 0.034;

    const hoodRadius = 0.068;
    const hoodCenterY = 0.105;

    const archHood = new THREE.Mesh(
      new THREE.TorusGeometry(hoodRadius, 0.011, 12, 32),
      bodyMat
    );
    archHood.rotation.y = Math.PI / 2;
    archHood.scale.set(1, 1, 5.5);
    archHood.position.set(0, hoodCenterY, 0);

    const glass = new THREE.Mesh(
      new THREE.CircleGeometry(hoodRadius - 0.008, 24),
      lensMat
    );
    glass.rotation.y = Math.PI / 2;
    glass.position.set(0, hoodCenterY, 0);

    const reticleRing = new THREE.Mesh(
      new THREE.RingGeometry(0.015, 0.019, 24),
      reticleMat
    );
    reticleRing.rotation.y = Math.PI / 2;
    reticleRing.position.set(0.002, hoodCenterY, 0);

    const reticleDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.0035, 12),
      reticleMat
    );
    reticleDot.rotation.y = Math.PI / 2;
    reticleDot.position.set(0.002, hoodCenterY, 0);

    opticGroup.add(
      railClamp,
      railTrim,
      archHood,
      glass,
      reticleRing,
      reticleDot
    );
    opticGroup.userData.sightWorldOffset = new THREE.Vector3(
      center.x,
      mountY + hoodCenterY,
      center.z
    );
    return opticGroup;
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
