import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, draco, prune, resample } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';
import { ktx2 } from 'ktx2-encoder/gltf-transform';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const inputPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(projectRoot, 'public/models/island.glb');
const outputPath = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(projectRoot, 'public/models/island.glb');
const distOutputPath = path.join(projectRoot, 'dist/models/island.glb');

async function main() {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input model not found: ${inputPath}`);
  }

  const beforeSize = fs.statSync(inputPath).size;
  console.log(`[optimize-island] Reading ${inputPath} (${(beforeSize / 1024 / 1024).toFixed(2)} MB)...`);

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'draco3d.encoder': await draco3d.createEncoderModule(),
    });

  const document = await io.read(inputPath);

  const animsBefore = document.getRoot().listAnimations().map((a) => a.getName());
  console.log(`[optimize-island] Animations before: ${animsBefore.length}`);

  // 1. Resize oversized textures (e.g., 2048x2048 bark -> 512x512, 1024x1024 leaves -> 512x512)
  const textures = document.getRoot().listTextures();
  for (const tex of textures) {
    const imgData = tex.getImage();
    if (!imgData || tex.getMimeType() === 'image/ktx2') continue;
    const meta = await sharp(imgData).metadata();
    const maxDim = tex.getName().toLowerCase().includes('bark') ? 512 : 512;
    if ((meta.width && meta.width > maxDim) || (meta.height && meta.height > maxDim)) {
      const resized = await sharp(imgData)
        .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      tex.setImage(new Uint8Array(resized));
      tex.setMimeType('image/png');
      console.log(
        `[optimize-island] Resized texture "${tex.getName()}" (${meta.width}x${meta.height} -> <=${maxDim}px, ${(imgData.byteLength / 1024).toFixed(1)} KB -> ${(resized.byteLength / 1024).toFixed(1)} KB PNG)`
      );
    }
  }

  const imageDecoder = async (buffer) => {
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(data), width: info.width, height: info.height };
  };

  // 2. Deduplicate, prune unused buffers, resample animations, compress textures to KTX2, and Draco-compress meshes
  await document.transform(
    dedup(),
    prune(),
    resample(),
    // Alpha foliage leaves: UASTC + RDO + Zstd supercompression for crisp alpha cutout edges
    ktx2({
      pattern: /leaves/i,
      isUASTC: true,
      enableRDO: true,
      rdoQualityLevel: 1.5,
      needSupercompression: true,
      generateMipmap: true,
      isPerceptual: true,
      isSetKTX2SRGBTransferFunc: true,
      imageDecoder,
    }),
    // Opaque bark & general textures: high-quality ETC1S for minimal download size & VRAM
    ktx2({
      isUASTC: false,
      qualityLevel: 210,
      compressionLevel: 2,
      generateMipmap: true,
      isPerceptual: true,
      isSetKTX2SRGBTransferFunc: true,
      imageDecoder,
    }),
    // Draco mesh compression
    draco({
      method: 'edgebreaker',
      encodeSpeed: 5,
      decodeSpeed: 5,
      quantizePosition: 14,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
      quantizeColor: 10,
      quantizeGeneric: 12,
    })
  );

  const animsAfter = document.getRoot().listAnimations().map((a) => a.getName());
  const extNames = document.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  console.log(`[optimize-island] Animations after: ${animsAfter.length}`);
  console.log(`[optimize-island] Extensions used: ${extNames.join(', ')}`);

  for (const tex of document.getRoot().listTextures()) {
    const buf = tex.getImage();
    console.log(
      `[optimize-island] Final texture "${tex.getName()}" (${tex.getMimeType()}): ${buf ? (buf.byteLength / 1024).toFixed(1) : 0} KB`
    );
  }

  await io.write(outputPath, document);
  if (fs.existsSync(path.dirname(distOutputPath))) {
    fs.copyFileSync(outputPath, distOutputPath);
  }

  const afterSize = fs.statSync(outputPath).size;
  const savedPct = ((1 - afterSize / beforeSize) * 100).toFixed(1);
  console.log(
    `[optimize-island] Done! ${(beforeSize / 1024 / 1024).toFixed(2)} MB -> ${(afterSize / 1024 / 1024).toFixed(2)} MB (${savedPct}% smaller)`
  );
}

main().catch((err) => {
  console.error('[optimize-island] Failed:', err);
  process.exit(1);
});
