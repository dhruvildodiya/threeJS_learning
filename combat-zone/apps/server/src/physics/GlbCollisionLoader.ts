import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}

interface GltfBufferView {
  byteOffset?: number;
  byteStride?: number;
}

interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
}

interface GltfMesh {
  primitives?: GltfPrimitive[];
}

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

interface GltfScene {
  nodes?: number[];
}

interface GltfDocument {
  scene?: number;
  scenes?: GltfScene[];
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
}

export interface ArenaCollisionData {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly sourceMeshCount: number;
}

const GLB_MAGIC = 0x46546c67;
const GLB_CHUNK_JSON = 0x4e4f534a;
const GLB_CHUNK_BIN = 0x004e4942;

export function resolveDefaultArenaGlbPath(): string {
  if (process.env.ARENA_GLB_PATH) {
    return path.resolve(process.env.ARENA_GLB_PATH);
  }

  const candidates = [
    path.resolve(
      import.meta.dirname,
      "../../../client/public/models/neon_outpost.glb"
    ),
    path.resolve(
      import.meta.dirname,
      "../../../../apps/client/public/models/neon_outpost.glb"
    ),
    path.resolve(process.cwd(), "apps/client/public/models/neon_outpost.glb"),
    path.resolve(process.cwd(), "../client/public/models/neon_outpost.glb"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

function identityMatrix(): Float64Array {
  const m = new Float64Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

function composeTRS(
  t: readonly [number, number, number] = [0, 0, 0],
  q: readonly [number, number, number, number] = [0, 0, 0, 1],
  s: readonly [number, number, number] = [1, 1, 1]
): Float64Array {
  const [qx, qy, qz, qw] = q;
  const [sx, sy, sz] = s;

  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;

  const out = new Float64Array(16);
  out[0] = (1 - (yy + zz)) * sx;
  out[1] = (xy + wz) * sx;
  out[2] = (xz - wy) * sx;
  out[3] = 0;

  out[4] = (xy - wz) * sy;
  out[5] = (1 - (xx + zz)) * sy;
  out[6] = (yz + wx) * sy;
  out[7] = 0;

  out[8] = (xz + wy) * sz;
  out[9] = (yz - wx) * sz;
  out[10] = (1 - (xx + yy)) * sz;
  out[11] = 0;

  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  out[15] = 1;
  return out;
}

function multiplyMatrices(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function getLocalMatrix(node: GltfNode): Float64Array {
  if (node.matrix && node.matrix.length === 16) {
    return Float64Array.from(node.matrix);
  }
  return composeTRS(node.translation, node.rotation, node.scale);
}

export async function loadCollisionGeometryFromGlb(
  glbPath: string = resolveDefaultArenaGlbPath()
): Promise<ArenaCollisionData> {
  const fileBuf = await readFile(glbPath);
  if (fileBuf.byteLength < 20 || fileBuf.readUInt32LE(0) !== GLB_MAGIC) {
    throw new Error(`Invalid GLB file at ${glbPath}`);
  }

  let jsonText: string | null = null;
  let binBuffer: Buffer | null = null;
  let offset = 12;

  while (offset + 8 <= fileBuf.byteLength) {
    const chunkLength = fileBuf.readUInt32LE(offset);
    const chunkType = fileBuf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    if (dataEnd > fileBuf.byteLength) {
      break;
    }

    if (chunkType === GLB_CHUNK_JSON) {
      jsonText = fileBuf.subarray(dataStart, dataEnd).toString("utf8");
    } else if (chunkType === GLB_CHUNK_BIN) {
      binBuffer = fileBuf.subarray(dataStart, dataEnd);
    }
    offset = dataEnd;
  }

  if (!jsonText || !binBuffer) {
    throw new Error(`Missing JSON or BIN chunk in GLB at ${glbPath}`);
  }

  const gltf = JSON.parse(jsonText) as GltfDocument;
  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const accessors = gltf.accessors ?? [];
  const bufferViews = gltf.bufferViews ?? [];

  const worldMatrices = new Map<number, Float64Array>();
  const visitNode = (nodeIdx: number, parentWorld: Float64Array) => {
    const node = nodes[nodeIdx];
    if (!node) {
      return;
    }
    const world = multiplyMatrices(parentWorld, getLocalMatrix(node));
    worldMatrices.set(nodeIdx, world);
    for (const childIdx of node.children ?? []) {
      visitNode(childIdx, world);
    }
  };

  const sceneIdx = gltf.scene ?? 0;
  const rootNodes =
    gltf.scenes?.[sceneIdx]?.nodes ??
    nodes.map((_, idx) => idx);
  const rootIdentity = identityMatrix();
  for (const idx of rootNodes) {
    if (!worldMatrices.has(idx)) {
      visitNode(idx, rootIdentity);
    }
  }

  const vertexChunks: Float32Array[] = [];
  const indexChunks: Uint32Array[] = [];
  let totalVertices = 0;
  let totalIndices = 0;
  let sourceMeshCount = 0;

  for (let nodeIdx = 0; nodeIdx < nodes.length; nodeIdx++) {
    const node = nodes[nodeIdx];
    if (!node?.name?.startsWith("COL_") || typeof node.mesh !== "number") {
      continue;
    }

    const mesh = meshes[node.mesh];
    const worldMatrix = worldMatrices.get(nodeIdx) ?? identityMatrix();
    if (!mesh?.primitives) {
      continue;
    }

    for (const prim of mesh.primitives) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) {
        continue;
      }

      const posAcc = accessors[posIdx];
      if (!posAcc || posAcc.bufferView === undefined) {
        continue;
      }
      const posView = bufferViews[posAcc.bufferView];
      if (!posView) {
        continue;
      }

      const posStride = posView.byteStride ?? 12;
      const posBase =
        binBuffer.byteOffset + (posView.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
      const dataView = new DataView(
        binBuffer.buffer,
        posBase,
        posAcc.count * posStride
      );

      const verts = new Float32Array(posAcc.count * 3);
      for (let i = 0; i < posAcc.count; i++) {
        const byteOff = i * posStride;
        const lx = dataView.getFloat32(byteOff, true);
        const ly = dataView.getFloat32(byteOff + 4, true);
        const lz = dataView.getFloat32(byteOff + 8, true);

        const outOff = i * 3;
        verts[outOff] =
          worldMatrix[0] * lx +
          worldMatrix[4] * ly +
          worldMatrix[8] * lz +
          worldMatrix[12];
        verts[outOff + 1] =
          worldMatrix[1] * lx +
          worldMatrix[5] * ly +
          worldMatrix[9] * lz +
          worldMatrix[13];
        verts[outOff + 2] =
          worldMatrix[2] * lx +
          worldMatrix[6] * ly +
          worldMatrix[10] * lz +
          worldMatrix[14];
      }

      let indices: Uint32Array;
      if (prim.indices !== undefined) {
        const idxAcc = accessors[prim.indices];
        if (!idxAcc || idxAcc.bufferView === undefined) {
          continue;
        }
        const idxView = bufferViews[idxAcc.bufferView];
        if (!idxView) {
          continue;
        }
        const idxBase =
          binBuffer.byteOffset +
          (idxView.byteOffset ?? 0) +
          (idxAcc.byteOffset ?? 0);
        indices = new Uint32Array(idxAcc.count);
        const idxDataView = new DataView(binBuffer.buffer, idxBase);

        if (idxAcc.componentType === 5123) {
          for (let i = 0; i < idxAcc.count; i++) {
            indices[i] = idxDataView.getUint16(i * 2, true) + totalVertices;
          }
        } else if (idxAcc.componentType === 5125) {
          for (let i = 0; i < idxAcc.count; i++) {
            indices[i] = idxDataView.getUint32(i * 4, true) + totalVertices;
          }
        } else if (idxAcc.componentType === 5121) {
          for (let i = 0; i < idxAcc.count; i++) {
            indices[i] = idxDataView.getUint8(i) + totalVertices;
          }
        } else {
          continue;
        }
      } else {
        indices = new Uint32Array(posAcc.count);
        for (let i = 0; i < posAcc.count; i++) {
          indices[i] = i + totalVertices;
        }
      }

      if (indices.length < 3) {
        continue;
      }

      vertexChunks.push(verts);
      indexChunks.push(indices);
      totalVertices += posAcc.count;
      totalIndices += indices.length;
      sourceMeshCount++;
    }
  }

  const mergedVertices = new Float32Array(totalVertices * 3);
  let vOff = 0;
  for (const chunk of vertexChunks) {
    mergedVertices.set(chunk, vOff);
    vOff += chunk.length;
  }

  const mergedIndices = new Uint32Array(totalIndices);
  let iOff = 0;
  for (const chunk of indexChunks) {
    mergedIndices.set(chunk, iOff);
    iOff += chunk.length;
  }

  return {
    vertices: mergedVertices,
    indices: mergedIndices,
    sourceMeshCount,
  };
}
