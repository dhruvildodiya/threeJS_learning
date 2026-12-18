import * as THREE from 'three';

class UnionFind {
  private parent: Int32Array;
  private rank: Uint8Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    this.rank = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      this.parent[i] = i;
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    while (this.parent[x] !== root) {
      const next = this.parent[x];
      this.parent[x] = root;
      x = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;

    if (this.rank[ra] < this.rank[rb]) {
      this.parent[ra] = rb;
    } else if (this.rank[ra] > this.rank[rb]) {
      this.parent[rb] = ra;
    } else {
      this.parent[rb] = ra;
      this.rank[ra] += 1;
    }
  }
}

function getTriangleMaterialMap(geometry: THREE.BufferGeometry, triCount: number): Int32Array {
  const matMap = new Int32Array(triCount);
  if (geometry.groups.length === 0) return matMap;

  for (const group of geometry.groups) {
    const startTri = Math.floor(group.start / 3);
    const endTri =
      group.count === Infinity
        ? triCount
        : Math.min(triCount, Math.floor((group.start + group.count) / 3));
    const matIdx = group.materialIndex ?? 0;
    for (let t = startTri; t < endTri; t++) {
      matMap[t] = matIdx;
    }
  }
  return matMap;
}

function buildSubGeometry(
  source: THREE.BufferGeometry,
  triIndices: number[],
  srcIndex: THREE.BufferAttribute | null,
  triMaterialMap: Int32Array,
  hasGroups: boolean
): THREE.BufferGeometry {
  const subGeo = new THREE.BufferGeometry();

  // Sort triangles by material index if source uses multi-material groups
  const orderedTris = hasGroups
    ? [...triIndices].sort((a, b) => triMaterialMap[a] - triMaterialMap[b])
    : triIndices;

  // Remap vertex indices so each split geometry only stores its own vertices
  const oldToNew = new Map<number, number>();
  const usedOldIndices: number[] = [];
  const newIndices = new Uint32Array(orderedTris.length * 3);

  for (let i = 0; i < orderedTris.length; i++) {
    const t = orderedTris[i];
    const base = t * 3;
    for (let k = 0; k < 3; k++) {
      const oldIdx = srcIndex ? srcIndex.getX(base + k) : base + k;
      let newIdx = oldToNew.get(oldIdx);
      if (newIdx === undefined) {
        newIdx = usedOldIndices.length;
        oldToNew.set(oldIdx, newIdx);
        usedOldIndices.push(oldIdx);
      }
      newIndices[i * 3 + k] = newIdx;
    }
  }

  // Copy all vertex attributes
  for (const [attrName, attr] of Object.entries(source.attributes)) {
    if (!(attr instanceof THREE.BufferAttribute)) continue;
    const itemSize = attr.itemSize;
    const ArrayCtor = attr.array.constructor as new (len: number) => THREE.TypedArray;
    const newArr = new ArrayCtor(usedOldIndices.length * itemSize);

    for (let newIdx = 0; newIdx < usedOldIndices.length; newIdx++) {
      const oldIdx = usedOldIndices[newIdx];
      const srcOffset = oldIdx * itemSize;
      const dstOffset = newIdx * itemSize;
      for (let c = 0; c < itemSize; c++) {
        newArr[dstOffset + c] = attr.array[srcOffset + c];
      }
    }

    subGeo.setAttribute(attrName, new THREE.BufferAttribute(newArr, itemSize, attr.normalized));
  }

  if (usedOldIndices.length <= 65535) {
    subGeo.setIndex(new THREE.BufferAttribute(new Uint16Array(newIndices), 1));
  } else {
    subGeo.setIndex(new THREE.BufferAttribute(newIndices, 1));
  }

  // Rebuild material groups if applicable
  if (hasGroups && orderedTris.length > 0) {
    let currentMat = triMaterialMap[orderedTris[0]];
    let groupStart = 0;
    for (let i = 1; i < orderedTris.length; i++) {
      const mat = triMaterialMap[orderedTris[i]];
      if (mat !== currentMat) {
        subGeo.addGroup(groupStart * 3, (i - groupStart) * 3, currentMat);
        currentMat = mat;
        groupStart = i;
      }
    }
    subGeo.addGroup(groupStart * 3, (orderedTris.length - groupStart) * 3, currentMat);
  }

  subGeo.computeBoundingBox();
  subGeo.computeBoundingSphere();
  return subGeo;
}

/**
 * Splits a BufferGeometry into connected components (loose parts) by welding
 * vertices that share the same quantized 3D position.
 * Returns null if the geometry is already a single connected component.
 */
export function splitGeometryByLooseParts(
  geometry: THREE.BufferGeometry
): THREE.BufferGeometry[] | null {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return null;

  const indexAttr = geometry.getIndex();
  const triCount = Math.floor((indexAttr ? indexAttr.count : posAttr.count) / 3);
  if (triCount <= 1) return null;

  // Quantize vertex positions so UV/normal seams at the same 3D coordinate stay connected
  const box = geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox!);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1e-3);
  const precision = 10000 / maxDim;

  const spatialMap = new Map<string, number>();
  const vertToSpatial = new Int32Array(posAttr.count);
  let nextSpatialId = 0;

  for (let v = 0; v < posAttr.count; v++) {
    const qx = Math.round(posAttr.getX(v) * precision);
    const qy = Math.round(posAttr.getY(v) * precision);
    const qz = Math.round(posAttr.getZ(v) * precision);
    const key = `${qx},${qy},${qz}`;
    let id = spatialMap.get(key);
    if (id === undefined) {
      id = nextSpatialId++;
      spatialMap.set(key, id);
    }
    vertToSpatial[v] = id;
  }

  const uf = new UnionFind(nextSpatialId);

  for (let t = 0; t < triCount; t++) {
    const base = t * 3;
    const i0 = indexAttr ? indexAttr.getX(base) : base;
    const i1 = indexAttr ? indexAttr.getX(base + 1) : base + 1;
    const i2 = indexAttr ? indexAttr.getX(base + 2) : base + 2;

    const s0 = vertToSpatial[i0];
    const s1 = vertToSpatial[i1];
    const s2 = vertToSpatial[i2];

    uf.union(s0, s1);
    uf.union(s0, s2);
  }

  const componentTris = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const base = t * 3;
    const i0 = indexAttr ? indexAttr.getX(base) : base;
    const root = uf.find(vertToSpatial[i0]);
    let list = componentTris.get(root);
    if (!list) {
      list = [];
      componentTris.set(root, list);
    }
    list.push(t);
  }

  if (componentTris.size <= 1) return null;

  const hasGroups = geometry.groups.length > 0;
  const triMaterialMap = getTriangleMaterialMap(geometry, triCount);

  const result: THREE.BufferGeometry[] = [];
  for (const tris of componentTris.values()) {
    result.push(buildSubGeometry(geometry, tris, indexAttr, triMaterialMap, hasGroups));
  }

  return result;
}

/**
 * Traverses a model and splits any non-skinned Mesh containing multiple disconnected
 * geometry islands into a Group of individual sub-Meshes.
 */
export function splitModelLooseParts(root: THREE.Object3D): void {
  if (root.userData.__loosePartsProcessed) return;
  root.userData.__loosePartsProcessed = true;

  const meshesToSplit: THREE.Mesh[] = [];
  root.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      !(child instanceof THREE.SkinnedMesh) &&
      !child.userData.__splitPart
    ) {
      meshesToSplit.push(child);
    }
  });

  for (const mesh of meshesToSplit) {
    const parent = mesh.parent;
    if (!parent) continue;

    const parts = splitGeometryByLooseParts(mesh.geometry);
    if (!parts) continue;

    const wrapper = new THREE.Group();
    wrapper.name = mesh.name;
    wrapper.position.copy(mesh.position);
    wrapper.quaternion.copy(mesh.quaternion);
    wrapper.scale.copy(mesh.scale);
    wrapper.visible = mesh.visible;
    wrapper.userData.__splitWrapper = true;

    parts.forEach((subGeo, idx) => {
      const subMesh = new THREE.Mesh(subGeo, mesh.material);
      subMesh.name = `${mesh.name || 'part'}_${idx + 1}`;
      subMesh.castShadow = mesh.castShadow;
      subMesh.receiveShadow = mesh.receiveShadow;
      subMesh.userData.__splitPart = true;
      wrapper.add(subMesh);
    });

    const childIdx = parent.children.indexOf(mesh);
    parent.remove(mesh);
    parent.add(wrapper);
    // Keep child ordering consistent
    if (childIdx >= 0 && childIdx < parent.children.length - 1) {
      parent.children.splice(parent.children.indexOf(wrapper), 1);
      parent.children.splice(childIdx, 0, wrapper);
    }

    mesh.geometry.dispose();
  }
}
