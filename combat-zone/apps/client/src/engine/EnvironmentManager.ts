import * as THREE from "three";
import { ArenaSurfaceStyler, markWideNeon } from "./ArenaSurfaceStyler";
import { AssetLoader } from "./AssetLoader";
import { disposeObject3D } from "./disposal";

export const DEFAULT_ARENA_MODEL_URL = "/models/neon_outpost.glb";

export type EnvironmentSource = "loading" | "glb" | "placeholder";

export interface EnvironmentStatus {
  source: EnvironmentSource;
  modelUrl: string;
  message: string;
}

export interface SpawnPoint {
  name: string;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

export class EnvironmentManager {
  private readonly scene: THREE.Scene;
  private readonly assetLoader: AssetLoader;
  private readonly styler = new ArenaSurfaceStyler();
  private activeEnvironment: THREE.Object3D | null = null;
  private abortController: AbortController | null = null;
  private isDisposed = false;

  constructor(scene: THREE.Scene, assetLoader: AssetLoader = new AssetLoader()) {
    this.scene = scene;
    this.assetLoader = assetLoader;
  }

  async loadEnvironment(
    modelUrl: string = DEFAULT_ARENA_MODEL_URL
  ): Promise<EnvironmentStatus> {
    this.cancelPendingLoad();
    this.clearEnvironment();

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const gltf = await this.assetLoader.loadGLTF(modelUrl, controller.signal);

      if (this.isDisposed || controller.signal.aborted) {
        disposeObject3D(gltf.scene);
        return {
          source: "glb",
          modelUrl,
          message: "Environment load cancelled.",
        };
      }

      gltf.scene.name = "NeonOutpostGLB";
      const box = new THREE.Box3();
      const size = new THREE.Vector3();
      gltf.scene.traverse((child) => {
        const isHelperProxy =
          child.name.startsWith("COL_") || child.name.startsWith("SPAWN_");
        if (isHelperProxy) {
          child.visible = false;
          child.castShadow = false;
          child.receiveShadow = false;
          return;
        }

        if (child instanceof THREE.Mesh) {
          child.receiveShadow = true;
          box.setFromObject(child);
          box.getSize(size);
          const isLargeFlatFloor =
            size.y < 0.35 && (size.x > 10 || size.z > 10);
          child.castShadow = !isLargeFlatFloor;

          const isRamp = child.name.startsWith("Structure_Ramps");
          if (isRamp) {
            if (Array.isArray(child.material)) {
              child.material = child.material.map((m) => {
                const cloned = m.clone();
                cloned.polygonOffset = true;
                cloned.polygonOffsetFactor = 4;
                cloned.polygonOffsetUnits = 4;
                return cloned;
              });
            } else if (child.material) {
              const cloned = child.material.clone();
              cloned.polygonOffset = true;
              cloned.polygonOffsetFactor = 4;
              cloned.polygonOffsetUnits = 4;
              child.material = cloned;
            }
          }

          if (child.name.startsWith("Props_NeonLights")) {
            const original = child.geometry;
            child.geometry = markWideNeon(original);
            original.dispose();
          }
          child.material = Array.isArray(child.material)
            ? child.material.map((m) => this.styler.style(m, child.name))
            : this.styler.style(child.material, child.name);

          const materials = Array.isArray(child.material)
            ? child.material
            : [child.material];
          for (const mat of materials) {
            if (mat) {
              mat.shadowSide = THREE.FrontSide;
            }
          }
        }
      });

      this.activeEnvironment = gltf.scene;
      this.styler.bake(this.getColliderMeshes());
      this.scene.add(gltf.scene);

      return {
        source: "glb",
        modelUrl,
        message: `Loaded 3D arena model from ${modelUrl}`,
      };
    } catch (error) {
      if (
        this.isDisposed ||
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return {
          source: "placeholder",
          modelUrl,
          message: "Environment load aborted.",
        };
      }

      const reason =
        error instanceof Error ? error.message : "Unknown loading error";
      console.info(
        `[EnvironmentManager] Using placeholder Neon Outpost geometry (${reason}). Place neon_outpost.glb at apps/client/public${modelUrl}.`
      );

      const placeholder = this.buildPlaceholderOutpost();
      this.activeEnvironment = placeholder;
      this.scene.add(placeholder);

      return {
        source: "placeholder",
        modelUrl,
        message: `Placeholder Neon Outpost active (place model at apps/client/public${modelUrl})`,
      };
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  getColliderMeshes(): THREE.Mesh[] {
    if (!this.activeEnvironment) {
      return [];
    }
    this.activeEnvironment.updateMatrixWorld(true);

    const colliders: THREE.Mesh[] = [];
    const isGLB = this.activeEnvironment.name === "NeonOutpostGLB";

    this.activeEnvironment.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) {
        return;
      }
      if (isGLB) {
        if (child.name.startsWith("COL_")) {
          colliders.push(child);
        }
      } else {
        colliders.push(child);
      }
    });

    return colliders;
  }

  getSpawnPoints(): SpawnPoint[] {
    if (!this.activeEnvironment) {
      return [];
    }
    this.activeEnvironment.updateMatrixWorld(true);

    const spawns: SpawnPoint[] = [];
    this.activeEnvironment.traverse((child) => {
      if (!child.name.startsWith("SPAWN_")) {
        return;
      }
      const position = new THREE.Vector3();
      child.getWorldPosition(position);
      // The markers in the model face the walls; look at the arena centre.
      const quaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.atan2(position.x, position.z)
      );
      spawns.push({ name: child.name, position, quaternion });
    });

    if (spawns.length > 0) {
      return spawns;
    }

    return [
      {
        name: "SPAWN_DEFAULT_1",
        position: new THREE.Vector3(14, 0.2, -11),
        quaternion: new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          -Math.PI * 0.75
        ),
      },
      {
        name: "SPAWN_DEFAULT_2",
        position: new THREE.Vector3(-14, 0.2, -11),
        quaternion: new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          -Math.PI * 0.25
        ),
      },
    ];
  }

  dispose(): void {
    this.isDisposed = true;
    this.cancelPendingLoad();
    this.clearEnvironment();
  }

  private cancelPendingLoad(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private clearEnvironment(): void {
    if (!this.activeEnvironment) {
      return;
    }
    this.scene.remove(this.activeEnvironment);
    disposeObject3D(this.activeEnvironment);
    this.styler.dispose();
    this.activeEnvironment = null;
  }

  private buildPlaceholderOutpost(): THREE.Group {
    const group = new THREE.Group();
    group.name = "NeonOutpostPlaceholder";

    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      roughness: 0.78,
      metalness: 0.25,
    });
    const wallMaterial = new THREE.MeshStandardMaterial({
      color: 0x263248,
      roughness: 0.6,
      metalness: 0.35,
    });
    const platformMaterial = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.4,
    });
    const coverMaterial = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.5,
      metalness: 0.45,
    });
    const cyanNeonMaterial = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.6,
      roughness: 0.3,
      metalness: 0.2,
    });
    const magentaNeonMaterial = new THREE.MeshStandardMaterial({
      color: 0xd946ef,
      emissive: 0xe879f9,
      emissiveIntensity: 1.5,
      roughness: 0.3,
      metalness: 0.2,
    });

    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      material: THREE.Material,
      castShadow = true
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };

    // Main arena floor (40 x 32)
    addBox(40, 0.5, 32, 0, -0.25, 0, floorMaterial, false);

    // Perimeter walls
    addBox(40, 4, 0.8, 0, 2, -16, wallMaterial);
    addBox(40, 4, 0.8, 0, 2, 16, wallMaterial);
    addBox(0.8, 4, 32, -20, 2, 0, wallMaterial);
    addBox(0.8, 4, 32, 20, 2, 0, wallMaterial);

    // Central elevated platform and approach ramps
    addBox(8, 1.2, 8, 0, 0.6, 0, platformMaterial);

    const northRamp = addBox(3.4, 0.3, 5.2, 0, 0.58, -6.2, platformMaterial);
    northRamp.rotation.x = 0.23;

    const southRamp = addBox(3.4, 0.3, 5.2, 0, 0.58, 6.2, platformMaterial);
    southRamp.rotation.x = -0.23;

    // Side corridor dividers (creating left and right flanking lanes)
    addBox(1.2, 3, 14, -11, 1.5, 0, wallMaterial);
    addBox(1.2, 3, 14, 11, 1.5, 0, wallMaterial);

    // Elevated corner decks
    addBox(6, 1.6, 6, -16, 0.8, -12, platformMaterial);
    addBox(6, 1.6, 6, 16, 0.8, 12, platformMaterial);

    // Tactical cover blocks
    addBox(2.4, 1.4, 1.2, -5.5, 0.7, -7, coverMaterial);
    addBox(2.4, 1.4, 1.2, 5.5, 0.7, 7, coverMaterial);
    addBox(1.2, 1.4, 2.4, -5.5, 0.7, 7, coverMaterial);
    addBox(1.2, 1.4, 2.4, 5.5, 0.7, -7, coverMaterial);
    addBox(2, 1.6, 2, -15.5, 0.8, 5, coverMaterial);
    addBox(2, 1.6, 2, 15.5, 0.8, -5, coverMaterial);

    // Neon trim strips
    addBox(8.1, 0.12, 8.1, 0, 1.22, 0, cyanNeonMaterial, false);
    addBox(39.2, 0.15, 0.12, 0, 3.85, -15.55, cyanNeonMaterial, false);
    addBox(39.2, 0.15, 0.12, 0, 3.85, 15.55, magentaNeonMaterial, false);
    addBox(0.12, 0.15, 14.1, -11, 3.05, 0, magentaNeonMaterial, false);
    addBox(0.12, 0.15, 14.1, 11, 3.05, 0, cyanNeonMaterial, false);

    return group;
  }
}
