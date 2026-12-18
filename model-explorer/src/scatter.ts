import * as THREE from 'three';
import { splitModelLooseParts } from './geometrySplitter';

export type ScatterGranularity = 'geometry' | 'meshes' | 'groups';
export type ScatterAxis = 'radial' | 'vertical' | 'horizontal';

interface ScatterItem {
  node: THREE.Object3D;
  originalLocalPos: THREE.Vector3;
  localOffset: THREE.Vector3;
}

export interface ScatterController {
  setAmount(amount: number): void;
  getAmount(): number;
  setGranularity(granularity: ScatterGranularity): void;
  setAxis(axis: ScatterAxis): void;
  getPartCount(): number;
  reset(): void;
}

function collectTargetNodes(root: THREE.Object3D, granularity: ScatterGranularity): THREE.Object3D[] {
  const nodes: THREE.Object3D[] = [];

  if (granularity === 'geometry') {
    splitModelLooseParts(root);
    root.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        nodes.push(child);
      }
    });
    return nodes;
  }

  if (granularity === 'meshes') {
    root.traverse((child) => {
      if (child.userData.__splitWrapper) {
        nodes.push(child);
      } else if (child instanceof THREE.Mesh && !child.userData.__splitPart) {
        nodes.push(child);
      }
    });
    return nodes;
  }

  // Unwrap single-child wrapper groups (common in Blender/GLTF exports)
  let groupRoot: THREE.Object3D = root;
  while (
    groupRoot.children.length === 1 &&
    groupRoot.children[0].children.length > 0 &&
    !(groupRoot.children[0] instanceof THREE.Mesh) &&
    !groupRoot.children[0].userData.__splitWrapper
  ) {
    groupRoot = groupRoot.children[0];
  }

  const box = new THREE.Box3();
  for (const child of groupRoot.children) {
    box.setFromObject(child);
    if (!box.isEmpty()) {
      nodes.push(child);
    }
  }
  return nodes;
}

function fallbackDirection(index: number, axis: ScatterAxis): THREE.Vector3 {
  const angle = index * 2.39996323; // golden angle
  if (axis === 'vertical') {
    const sign = index % 2 === 0 ? 1 : -1;
    return new THREE.Vector3(0, sign, 0);
  }
  if (axis === 'horizontal') {
    return new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)).normalize();
  }
  return new THREE.Vector3(Math.cos(angle), 0.35, Math.sin(angle)).normalize();
}

export function createScatterController(root: THREE.Object3D): ScatterController {
  let amount = 0;
  let granularity: ScatterGranularity = 'meshes';
  let axis: ScatterAxis = 'radial';
  let items: ScatterItem[] = [];

  const restoreOriginals = () => {
    for (const item of items) {
      item.node.position.copy(item.originalLocalPos);
    }
  };

  const apply = () => {
    for (const item of items) {
      item.node.position
        .copy(item.originalLocalPos)
        .addScaledVector(item.localOffset, amount);
    }
  };

  const rebuildIndex = () => {
    restoreOriginals();
    items = [];

    root.updateMatrixWorld(true);
    const modelBox = new THREE.Box3().setFromObject(root);
    if (modelBox.isEmpty()) return;

    const modelCenter = modelBox.getCenter(new THREE.Vector3());
    const modelSize = modelBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(modelSize.x, modelSize.y, modelSize.z, 0.1);

    const nodes = collectTargetNodes(root, granularity);
    const partBox = new THREE.Box3();
    const partCenter = new THREE.Vector3();
    const nodeWorldPos = new THREE.Vector3();

    nodes.forEach((node, index) => {
      const originalLocalPos = node.position.clone();
      partBox.setFromObject(node);
      partBox.getCenter(partCenter);

      const dir = partCenter.clone().sub(modelCenter);
      if (axis === 'vertical') {
        dir.set(0, dir.y, 0);
      } else if (axis === 'horizontal') {
        dir.set(dir.x, 0, dir.z);
      }

      const dist = dir.length();
      if (dist < 1e-5) {
        dir.copy(fallbackDirection(index, axis));
      } else {
        dir.divideScalar(dist);
      }

      const offsetWorld = dir.multiplyScalar(maxDim * 0.65 + dist * 0.8);

      node.getWorldPosition(nodeWorldPos);
      const targetWorldPos = nodeWorldPos.clone().add(offsetWorld);
      const targetLocalPos = node.parent
        ? node.parent.worldToLocal(targetWorldPos)
        : targetWorldPos;

      const localOffset = targetLocalPos.sub(originalLocalPos);

      items.push({
        node,
        originalLocalPos,
        localOffset,
      });
    });

    apply();
  };

  rebuildIndex();

  return {
    setAmount(nextAmount: number) {
      amount = THREE.MathUtils.clamp(nextAmount, 0, 1);
      apply();
    },
    getAmount() {
      return amount;
    },
    setGranularity(nextGranularity: ScatterGranularity) {
      if (granularity === nextGranularity) return;
      granularity = nextGranularity;
      rebuildIndex();
    },
    setAxis(nextAxis: ScatterAxis) {
      if (axis === nextAxis) return;
      axis = nextAxis;
      rebuildIndex();
    },
    getPartCount() {
      return items.length;
    },
    reset() {
      amount = 0;
      apply();
    },
  };
}
