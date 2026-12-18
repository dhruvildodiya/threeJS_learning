import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');

export interface LoadedModelResult {
  gltf: GLTF;
  mainFileName: string;
}

function normalizePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

export function isModelEntryFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.glb') || lower.endsWith('.gltf');
}

/**
 * Loads a .glb or .gltf from one or more files (e.g. .gltf + .bin + textures).
 * Uses LoadingManager.setURLModifier so external buffers/textures resolve to blob URLs.
 */
export async function loadModelFromFiles(files: File[]): Promise<LoadedModelResult> {
  const modelFile = files.find(isModelEntryFile);
  if (!modelFile) {
    throw new Error('No .glb or .gltf file found. Please select a .glb, or a .gltf with its .bin/textures.');
  }

  const blobUrls: string[] = [];
  const pathMap = new Map<string, string>();
  const nameMap = new Map<string, string>();

  const registerFile = (file: File) => {
    const blobUrl = URL.createObjectURL(file);
    blobUrls.push(blobUrl);

    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (relPath) {
      // Strip top-level folder name if dropped/selected as a directory
      const parts = relPath.split('/').filter(Boolean);
      if (parts.length > 1) {
        pathMap.set(normalizePath(parts.slice(1).join('/')), blobUrl);
      }
      pathMap.set(normalizePath(relPath), blobUrl);
    }

    nameMap.set(file.name.toLowerCase(), blobUrl);
  };

  for (const file of files) {
    registerFile(file);
  }

  const rootUrl = nameMap.get(modelFile.name.toLowerCase())!;
  const manager = new THREE.LoadingManager();

  manager.setURLModifier((url) => {
    if (url === rootUrl) return url;

    // GLTFLoader resolves relative paths against the root blob URL (e.g. blob:http://.../portable_generator.bin)
    let cleanPath = url;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'blob:') {
        const lastSlash = parsed.pathname.lastIndexOf('/');
        cleanPath = lastSlash >= 0 ? parsed.pathname.slice(lastSlash + 1) : parsed.pathname;
      } else {
        cleanPath = parsed.pathname;
      }
    } catch {
      // Relative path string
    }

    const decoded = decodeURIComponent(cleanPath);
    const normalized = normalizePath(decoded);
    if (pathMap.has(normalized)) {
      return pathMap.get(normalized)!;
    }

    // Try matching suffix against registered relative paths (handles nested texture folders)
    for (const [key, blobUrl] of pathMap.entries()) {
      if (key.endsWith(`/${normalized}`) || normalized.endsWith(`/${key}`)) {
        return blobUrl;
      }
    }

    const basename = normalized.split('/').pop() ?? normalized;
    if (nameMap.has(basename)) {
      return nameMap.get(basename)!;
    }

    return url;
  });

  const loader = new GLTFLoader(manager);
  loader.setDRACOLoader(dracoLoader);

  try {
    const gltf = await loader.loadAsync(rootUrl);
    gltf.scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return { gltf, mainFileName: modelFile.name };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (modelFile.name.toLowerCase().endsWith('.gltf') && rawMsg.includes('Failed to load buffer')) {
      throw new Error(
        `${rawMsg} For .gltf models, drop the whole folder (or select .gltf + .bin + textures together), or use a .glb file.`
      );
    }
    throw err;
  } finally {
    for (const url of blobUrls) {
      URL.revokeObjectURL(url);
    }
  }
}

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;

    child.geometry?.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of materials) {
      if (!mat) continue;
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
        }
      }
      mat.dispose();
    }
  });
}

/**
 * Centers the model horizontally at the origin, rests its base on y = 0,
 * and positions the camera + OrbitControls target to frame it cleanly.
 */
export function frameObject(
  object: THREE.Object3D,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls
): number {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return 1;

  const center = box.getCenter(new THREE.Vector3());
  const rawSize = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.1);

  // Center horizontally and float above the floor so radial/vertical scatter has room
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= box.min.y - maxDim * 0.45;

  const framedBox = new THREE.Box3().setFromObject(object);
  const framedCenter = framedBox.getCenter(new THREE.Vector3());

  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.6;

  camera.position.set(
    framedCenter.x + distance * 0.7,
    framedCenter.y + distance * 0.5,
    framedCenter.z + distance * 0.9
  );
  camera.near = Math.max(0.01, maxDim / 500);
  camera.far = Math.max(1000, maxDim * 100);
  camera.updateProjectionMatrix();

  controls.target.copy(framedCenter);
  controls.update();
  return maxDim;
}

export interface FocusPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  near: number;
}

/**
 * Computes the target camera position and OrbitControls target to frame an object in-place.
 */
export function computeFocusPose(
  object: THREE.Object3D,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls
): FocusPose | null {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return null;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.05);

  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * 2.1;

  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-6) {
    dir.set(0.7, 0.5, 0.9);
  }
  dir.normalize();

  return {
    position: center.clone().addScaledVector(dir, distance),
    target: center,
    near: Math.max(0.005, maxDim / 500),
  };
}
