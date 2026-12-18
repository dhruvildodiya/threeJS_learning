import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { PhysicsWorld } from "./PhysicsWorld";

export class ArenaColliders {
  private readonly physicsWorld: PhysicsWorld;
  private colliders: RAPIER.Collider[] = [];

  constructor(physicsWorld: PhysicsWorld) {
    this.physicsWorld = physicsWorld;
  }

  buildFromMeshes(meshes: readonly THREE.Mesh[]): number {
    this.clear();

    const { rapier, world } = this.physicsWorld;
    const vertex = new THREE.Vector3();

    const vertexChunks: Float32Array[] = [];
    const indexChunks: Uint32Array[] = [];
    let totalVertices = 0;
    let totalIndices = 0;

    for (const mesh of meshes) {
      const positionAttr = mesh.geometry.getAttribute("position");
      if (!positionAttr || positionAttr.count === 0) {
        continue;
      }

      mesh.updateWorldMatrix(true, false);
      const worldMatrix = mesh.matrixWorld;

      const vertices = new Float32Array(positionAttr.count * 3);
      for (let i = 0; i < positionAttr.count; i++) {
        vertex.fromBufferAttribute(positionAttr, i).applyMatrix4(worldMatrix);
        const offset = i * 3;
        vertices[offset] = vertex.x;
        vertices[offset + 1] = vertex.y;
        vertices[offset + 2] = vertex.z;
      }

      const indexAttr = mesh.geometry.getIndex();
      let indices: Uint32Array;
      if (indexAttr) {
        indices = new Uint32Array(indexAttr.count);
        for (let i = 0; i < indexAttr.count; i++) {
          indices[i] = indexAttr.getX(i) + totalVertices;
        }
      } else {
        indices = new Uint32Array(positionAttr.count);
        for (let i = 0; i < positionAttr.count; i++) {
          indices[i] = i + totalVertices;
        }
      }

      if (indices.length < 3) {
        continue;
      }

      vertexChunks.push(vertices);
      indexChunks.push(indices);
      totalVertices += positionAttr.count;
      totalIndices += indices.length;
    }

    if (totalIndices < 3) {
      return 0;
    }

    const mergedVertices = new Float32Array(totalVertices * 3);
    let vOffset = 0;
    for (const chunk of vertexChunks) {
      mergedVertices.set(chunk, vOffset);
      vOffset += chunk.length;
    }

    const mergedIndices = new Uint32Array(totalIndices);
    let iOffset = 0;
    for (const chunk of indexChunks) {
      mergedIndices.set(chunk, iOffset);
      iOffset += chunk.length;
    }

    const colliderDesc = rapier.ColliderDesc.trimesh(
      mergedVertices,
      mergedIndices
    );
    const collider = world.createCollider(colliderDesc);
    this.colliders.push(collider);

    return meshes.length;
  }

  clear(): void {
    const { world } = this.physicsWorld;
    for (const collider of this.colliders) {
      world.removeCollider(collider, false);
    }
    this.colliders = [];
  }
}
