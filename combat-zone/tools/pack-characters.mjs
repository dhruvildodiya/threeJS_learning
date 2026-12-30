// Packs source characters into small GLBs: only the clips the game plays, binary buffers.
// Usage: node tools/pack-characters.mjs
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const client = path.resolve(import.meta.dirname, "../apps/client");
const outDir = path.join(client, "public/models/characters");
const CHARACTERS = {
  swat: "male/Swat.gltf",
  scifi: "female/SciFi.gltf",
  spacesuit: "male/Spacesuit.gltf",
  punk: "female/Punk.gltf",
};
const CLIPS = new Set([
  "Death",
  "Idle_Gun_Pointing",
  "Run",
  "Run_Back",
  "Run_Left",
  "Run_Right",
  "Walk",
]);

mkdirSync(outDir, { recursive: true });
for (const [name, source] of Object.entries(CHARACTERS)) {
  const file = path.join(client, "assets-source", source);
  const gltf = JSON.parse(readFileSync(file, "utf8"));
  const bin = Buffer.from(gltf.buffers[0].uri.split(",")[1], "base64");
  gltf.animations = gltf.animations.filter((clip) => CLIPS.has(clip.name));

  // Some characters come holding a pistol; the game gives them their gun.
  const pistol = gltf.nodes.find((node) => node.name === "Pistol");
  if (pistol) {
    for (const node of gltf.nodes) {
      node.children = node.children?.filter((i) => gltf.nodes[i] !== pistol);
    }
    gltf.meshes[pistol.mesh].primitives = gltf.meshes[pistol.mesh].primitives.slice(0, 1);
    delete pistol.mesh;
    delete pistol.skin;
  }

  const accessorMap = new Map();
  const useAccessor = (index) => {
    if (!accessorMap.has(index)) accessorMap.set(index, accessorMap.size);
    return accessorMap.get(index);
  };
  for (const mesh of gltf.meshes) {
    for (const prim of mesh.primitives) {
      if (prim.targets) throw new Error(`${source}: morph targets unsupported`);
      for (const key in prim.attributes) {
        prim.attributes[key] = useAccessor(prim.attributes[key]);
      }
      if (prim.indices !== undefined) prim.indices = useAccessor(prim.indices);
    }
  }
  for (const skin of gltf.skins ?? []) {
    if (skin.inverseBindMatrices !== undefined) {
      skin.inverseBindMatrices = useAccessor(skin.inverseBindMatrices);
    }
  }
  for (const clip of gltf.animations) {
    for (const sampler of clip.samplers) {
      sampler.input = useAccessor(sampler.input);
      sampler.output = useAccessor(sampler.output);
    }
  }

  const viewMap = new Map();
  const views = [];
  const chunks = [];
  let offset = 0;
  gltf.accessors = [...accessorMap.keys()].map((oldIndex) => {
    const accessor = { ...gltf.accessors[oldIndex] };
    if (accessor.sparse) throw new Error(`${source}: sparse accessors unsupported`);
    if (!viewMap.has(accessor.bufferView)) {
      const view = { ...gltf.bufferViews[accessor.bufferView], buffer: 0 };
      const start = view.byteOffset ?? 0;
      const padded = Buffer.alloc(Math.ceil(view.byteLength / 4) * 4);
      bin.copy(padded, 0, start, start + view.byteLength);
      viewMap.set(accessor.bufferView, views.length);
      views.push({ ...view, byteOffset: offset });
      chunks.push(padded);
      offset += padded.length;
    }
    accessor.bufferView = viewMap.get(accessor.bufferView);
    return accessor;
  });
  gltf.bufferViews = views;
  gltf.buffers = [{ byteLength: offset }];

  const json = Buffer.from(JSON.stringify(gltf));
  const jsonPadded = Buffer.concat([
    json,
    Buffer.alloc((4 - (json.length % 4)) % 4, 0x20),
  ]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + jsonPadded.length + offset, 8);
  header.writeUInt32LE(jsonPadded.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(offset, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const out = path.join(outDir, `${name}.glb`);
  writeFileSync(out, Buffer.concat([header, jsonPadded, binHeader, ...chunks]));
  const kb = (f) => Math.round(statSync(f).size / 1024);
  console.log(`${name}: ${kb(file)} KB -> ${kb(out)} KB`);
}
