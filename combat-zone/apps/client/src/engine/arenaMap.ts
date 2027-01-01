import * as THREE from "three";
import type { ZoneColors } from "./arenaThemes";

export const MAP_PIXELS_PER_METRE = 8;
/** Metres from the arena's centre to the edge of the drawing. */
export const MAP_HALF_SIZE = 34;

const DECK_HEIGHT = 4.5;
const GROUND = new THREE.Color(0x22304f);
const DECK = new THREE.Color(0x5a6f9e);
const COVER = "#a9b9dc";
const WALL = "#ffffff";
const WALLS = /^COL_(outerwall|lab|gate|door|entry)(_|\d|$)/;
/** Places to stand, shaded by height so ramps read as slopes. */
const FLOORS = /^COL_(floor|spawn|labmass|landing|hubroof|ramp)(_|\d|$)/;

/** Draws the arena from above, north up, out of the shapes players bump into. */
export function drawArenaMap(
  meshes: readonly THREE.Mesh[],
  zoneColors: ZoneColors
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = MAP_HALF_SIZE * 2 * MAP_PIXELS_PER_METRE;
  const context = canvas.getContext("2d");
  if (!context) {
    return canvas;
  }
  context.scale(MAP_PIXELS_PER_METRE, MAP_PIXELS_PER_METRE);
  context.translate(MAP_HALF_SIZE, MAP_HALF_SIZE);
  // Hides the hairlines between neighbouring triangles.
  context.lineWidth = 0.08;
  context.lineJoin = "round";

  const shapes = meshes
    .map((mesh) => ({ mesh, top: new THREE.Box3().setFromObject(mesh).max.y }))
    .sort((a, b) => a.top - b.top);
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  const shade = new THREE.Color();
  for (const { mesh } of shapes) {
    const isFloor = FLOORS.test(mesh.name);
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.getIndex();
    const count = index?.count ?? position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      corners.forEach((corner, k) =>
        corner
          .fromBufferAttribute(position, index ? index.getX(i + k) : i + k)
          .applyMatrix4(mesh.matrixWorld)
      );
      const [a, b, c] = corners;
      const facesUp =
        (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 1e-4;
      if (!facesUp) {
        continue;
      }
      if (isFloor) {
        const height = (a.y + b.y + c.y) / 3 / DECK_HEIGHT;
        shade.lerpColors(GROUND, DECK, Math.max(0, Math.min(1, height)));
      }
      context.fillStyle = context.strokeStyle = isFloor
        ? shade.getStyle()
        : WALLS.test(mesh.name)
          ? WALL
          : COVER;
      context.beginPath();
      context.moveTo(a.x, a.z);
      context.lineTo(b.x, b.z);
      context.lineTo(c.x, c.z);
      context.closePath();
      context.fill();
      context.stroke();
    }
  }

  // Each corner wears its colour from the arena, so players can tell them apart.
  context.globalCompositeOperation = "source-atop";
  const zones = [
    [1, -1, zoneColors.northEast],
    [-1, -1, zoneColors.northWest],
    [-1, 1, zoneColors.southWest],
    [1, 1, zoneColors.southEast],
  ] as const;
  for (const [x, z, color] of zones) {
    const rgb = `${(color >> 16) & 255}, ${(color >> 8) & 255}, ${color & 255}`;
    const glow = context.createRadialGradient(x * 27, z * 27, 2, x * 27, z * 27, 27);
    glow.addColorStop(0, `rgba(${rgb}, 0.6)`);
    glow.addColorStop(1, `rgba(${rgb}, 0)`);
    context.fillStyle = glow;
    context.fillRect(-MAP_HALF_SIZE, -MAP_HALF_SIZE, MAP_HALF_SIZE * 2, MAP_HALF_SIZE * 2);
  }
  return canvas;
}
