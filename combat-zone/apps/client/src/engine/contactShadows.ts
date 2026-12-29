import * as THREE from "three";

const HALF_EXTENT = 32;
const RESOLUTION = 1024;
const BLUR_RADIUS_PX = 5;
/** Walkable heights in the arena: ground and upper deck. */
const LEVELS = [0, 4.5] as const;
const MIN_ABOVE = 0.15;
const MAX_ABOVE = 1.2;

/** Three box blurs approximate a gaussian; clamps at the edges. */
export function blurField(
  field: Float32Array,
  size: number,
  radius: number
): Float32Array {
  let source = field;
  const window = radius * 2 + 1;
  for (let pass = 0; pass < 6; pass++) {
    const horizontal = pass % 2 === 0;
    const target = new Float32Array(source.length);
    const at = (line: number, i: number) => {
      const c = Math.max(0, Math.min(size - 1, i));
      return source[horizontal ? line * size + c : c * size + line];
    };
    for (let line = 0; line < size; line++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) {
        sum += at(line, i);
      }
      for (let i = 0; i < size; i++) {
        target[horizontal ? line * size + i : i * size + line] = sum / window;
        sum += at(line, i + radius + 1) - at(line, i - radius);
      }
    }
    source = target;
  }
  return source;
}

/**
 * Bakes where solid objects stand on each floor, seen from above, then blurs
 * it. Floors darken around walls and crates for one texture read per pixel.
 * Red is the ground floor, green the upper deck.
 */
export function bakeContactShadows(
  colliders: readonly THREE.Mesh[]
): THREE.DataTexture {
  const data = new Uint8Array(RESOLUTION * RESOLUTION * 4);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = RESOLUTION;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const box = new THREE.Box3();
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const toPixel = (v: number) =>
    ((v + HALF_EXTENT) / (HALF_EXTENT * 2)) * RESOLUTION;

  LEVELS.forEach((level, channel) => {
    if (!ctx) {
      return;
    }
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, RESOLUTION, RESOLUTION);
    ctx.fillStyle = "#fff";
    for (const mesh of colliders) {
      box.setFromObject(mesh);
      if (box.max.y < level + MIN_ABOVE || box.min.y > level + MAX_ABOVE) {
        continue;
      }
      // Every face of a closed solid, flattened, covers its footprint.
      const position = mesh.geometry.getAttribute("position");
      const index = mesh.geometry.getIndex();
      const count = index ? index.count : position.count;
      ctx.beginPath();
      for (let i = 0; i < count; i += 3) {
        corners.forEach((corner, k) => {
          corner
            .fromBufferAttribute(position, index ? index.getX(i + k) : i + k)
            .applyMatrix4(mesh.matrixWorld);
        });
        // Consistent winding, or overlapping faces would cancel out.
        const [a, b, c] = corners;
        const flip =
          (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) < 0;
        const [second, third] = flip ? [c, b] : [b, c];
        ctx.moveTo(toPixel(a.x), toPixel(a.z));
        ctx.lineTo(toPixel(second.x), toPixel(second.z));
        ctx.lineTo(toPixel(third.x), toPixel(third.z));
        ctx.closePath();
      }
      ctx.fill();
    }
    const pixels = ctx.getImageData(0, 0, RESOLUTION, RESOLUTION).data;
    const field = new Float32Array(RESOLUTION * RESOLUTION);
    for (let i = 0; i < field.length; i++) {
      field[i] = pixels[i * 4];
    }
    const blurred = blurField(field, RESOLUTION, BLUR_RADIUS_PX);
    for (let i = 0; i < blurred.length; i++) {
      data[i * 4 + channel] = blurred[i];
    }
  });

  const texture = new THREE.DataTexture(data, RESOLUTION, RESOLUTION);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
