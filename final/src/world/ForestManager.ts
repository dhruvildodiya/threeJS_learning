import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

interface AnimatedTreeInstance {
  instancedMesh: THREE.InstancedMesh;
  index: number;
  baseMatrix: THREE.Matrix4;
  phase: number;
  speed: number;
}

export class ForestManager {
  public treeMeshes: THREE.Object3D[] = [];
  private animatedTreeInstances: AnimatedTreeInstance[] = [];
  private readonly tempRotEuler = new THREE.Euler();
  private readonly tempRotMatrix = new THREE.Matrix4();
  private readonly tempFinalMatrix = new THREE.Matrix4();

  constructor() {}

  /**
   * High-Performance Optimizer & Batcher:
   * 1. Batches identical undergrowth meshes (ferns, grasses, bushes — including main island plants)
   *    and all 50+ forest tree primitives into GPU InstancedMesh nodes (cutting ~350+ draw calls down to ~15).
   * 2. Deduplicates multi-primitive tree trunk Rapier cylinder colliders (1 per tree instead of 2).
   * 3. Disables shadow-casting on micro-foliage to eliminate shadow-pass fillrate bottlenecks.
   * 4. Updates per-instance tree canopy wind sway in minimal matrix operations.
   */
  public optimizeAndBatchForest(model: THREE.Object3D, scene: THREE.Scene, physics: PhysicsWorld): void {
    const foliageGroups = new Map<string, { geom: THREE.BufferGeometry; mat: THREE.Material; meshes: THREE.Mesh[] }>();
    const treeGroups = new Map<
      string,
      {
        geom: THREE.BufferGeometry;
        mat: THREE.Material;
        entries: { mesh: THREE.Mesh; treeId: string }[];
      }
    >();
    const registeredTreeColliders = new Set<string>();
    const treePhaseMap = new Map<string, { phase: number; speed: number }>();
    let treeCounter = 0;

    model.updateMatrixWorld(true);

    const addToBatch = (
      map: Map<string, { geom: THREE.BufferGeometry; mat: THREE.Material; meshes: THREE.Mesh[] }>,
      mesh: THREE.Mesh
    ) => {
      if (Array.isArray(mesh.material) || !mesh.material) return;
      const key = `${mesh.geometry.uuid}|${mesh.material.uuid}`;
      let entry = map.get(key);
      if (!entry) {
        entry = { geom: mesh.geometry, mat: mesh.material, meshes: [] };
        map.set(key, entry);
      }
      entry.meshes.push(mesh);
    };

    model.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const name = mesh.name;

      // Soft foliage: never cast shadows (only receive)
      if (
        name.includes('Fern') ||
        name.includes('Grass') ||
        name.includes('Bush') ||
        name.includes('Flower')
      ) {
        mesh.castShadow = false;
        mesh.receiveShadow = true;
      }

      if (
        name.startsWith('Forest_Fern') ||
        name.startsWith('Plant_Fern') ||
        name.startsWith('Forest_Grass') ||
        name.startsWith('Plant_GrassTuft') ||
        name.startsWith('Forest_Bush') ||
        name.startsWith('Plant_Bush')
      ) {
        addToBatch(foliageGroups, mesh);
      } else if (name.startsWith('Forest_Maple') || name.startsWith('Forest_Birch')) {
        if (Array.isArray(mesh.material) || !mesh.material) return;

        // Parent group holds shared pivot for multi-primitive tree (bark + leaves)
        const treeRoot =
          mesh.parent && mesh.parent !== model && mesh.parent.name.startsWith('Forest_')
            ? mesh.parent
            : mesh;
        const treeId = treeRoot.name || `${treeRoot.id}`;

        if (!registeredTreeColliders.has(treeId)) {
          registeredTreeColliders.add(treeId);
          const worldPos = new THREE.Vector3();
          treeRoot.getWorldPosition(worldPos);
          const trunkRadius = treeId.includes('Maple') ? 0.48 : 0.38;
          const trunkHalfH = 3.5;
          physics.addCylinderCollider(
            trunkHalfH,
            trunkRadius,
            new THREE.Vector3(worldPos.x, worldPos.y + trunkHalfH, worldPos.z)
          );
          const idx = treeCounter++;
          treePhaseMap.set(treeId, {
            phase: idx * 0.65,
            speed: 1.1 + (idx % 4) * 0.2,
          });
          this.treeMeshes.push(treeRoot);
        }

        const key = `${mesh.geometry.uuid}|${mesh.material.uuid}`;
        let group = treeGroups.get(key);
        if (!group) {
          group = { geom: mesh.geometry, mat: mesh.material, entries: [] };
          treeGroups.set(key, group);
        }
        group.entries.push({ mesh, treeId });
      }
    });

    // 1. Static Foliage InstancedMeshes
    let foliageBatchedCount = 0;
    let foliageDrawCalls = 0;
    foliageGroups.forEach((group, key) => {
      if (group.meshes.length < 2) return;
      const instancedMesh = new THREE.InstancedMesh(group.geom, group.mat, group.meshes.length);
      instancedMesh.name = `Instanced_Foliage_${key.slice(0, 8)}`;
      instancedMesh.castShadow = false;
      instancedMesh.receiveShadow = true;

      group.meshes.forEach((mesh, idx) => {
        mesh.updateWorldMatrix(true, false);
        instancedMesh.setMatrixAt(idx, mesh.matrixWorld);
        mesh.visible = false;
      });
      instancedMesh.instanceMatrix.needsUpdate = true;
      instancedMesh.computeBoundingSphere();
      scene.add(instancedMesh);
      foliageBatchedCount += group.meshes.length;
      foliageDrawCalls++;
    });

    // 2. Wind-Animated Forest Tree InstancedMeshes
    let treeMeshCount = 0;
    let treeDrawCalls = 0;
    treeGroups.forEach((group, key) => {
      if (group.entries.length === 0) return;
      const instancedMesh = new THREE.InstancedMesh(group.geom, group.mat, group.entries.length);
      instancedMesh.name = `Instanced_Trees_${key.slice(0, 8)}`;
      instancedMesh.castShadow = true;
      instancedMesh.receiveShadow = true;

      group.entries.forEach(({ mesh, treeId }, idx) => {
        mesh.updateWorldMatrix(true, false);
        const baseMatrix = mesh.matrixWorld.clone();
        instancedMesh.setMatrixAt(idx, baseMatrix);
        mesh.visible = false;

        const timing = treePhaseMap.get(treeId) || { phase: idx * 0.65, speed: 1.2 };
        this.animatedTreeInstances.push({
          instancedMesh,
          index: idx,
          baseMatrix,
          phase: timing.phase,
          speed: timing.speed,
        });
      });

      instancedMesh.instanceMatrix.needsUpdate = true;
      instancedMesh.computeBoundingSphere();
      scene.add(instancedMesh);
      treeMeshCount += group.entries.length;
      treeDrawCalls++;
    });

    console.log(
      `[ForestManager] Performance optimization complete:\n` +
      `  - Batched ${foliageBatchedCount} foliage meshes into ${foliageDrawCalls} InstancedMesh draw calls\n` +
      `  - Batched ${treeMeshCount} tree sub-meshes (${registeredTreeColliders.size} trees) into ${treeDrawCalls} InstancedMesh draw calls\n` +
      `  - Registered ${registeredTreeColliders.size} deduplicated cylinder trunk colliders`
    );
  }

  public initFromModel(_model: THREE.Object3D): void {}

  public async loadAndSpawnForest(_walkableMeshes: THREE.Object3D[]): Promise<void> {}

  public update(elapsed: number): void {
    if (this.animatedTreeInstances.length === 0) return;

    const updatedMeshes = new Set<THREE.InstancedMesh>();
    for (let i = 0; i < this.animatedTreeInstances.length; i++) {
      const item = this.animatedTreeInstances[i];
      const swayZ = Math.sin(elapsed * item.speed + item.phase) * 0.016;
      const swayX = Math.cos(elapsed * (item.speed * 0.8) + item.phase) * 0.011;
      this.tempRotEuler.set(swayX, 0, swayZ);
      this.tempRotMatrix.makeRotationFromEuler(this.tempRotEuler);
      this.tempFinalMatrix.multiplyMatrices(item.baseMatrix, this.tempRotMatrix);
      item.instancedMesh.setMatrixAt(item.index, this.tempFinalMatrix);
      updatedMeshes.add(item.instancedMesh);
    }

    updatedMeshes.forEach((im) => {
      im.instanceMatrix.needsUpdate = true;
    });
  }
}
