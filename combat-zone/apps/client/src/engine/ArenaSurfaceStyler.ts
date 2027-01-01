import * as THREE from "three";
import type { ArenaTheme } from "./arenaThemes";
import { ZONE_GLSL, createZoneUniforms } from "./arenaZones";
import { bakeContactShadows } from "./contactShadows";

type SurfaceKind =
  | "wall"
  | "floor"
  | "prop"
  | "trim"
  | "neon"
  | "paint"
  | "mark"
  | "roof"
  | "lamp";

/** The depot model names the surface it wants. */
const DEPOT_SURFACES: Readonly<Record<string, SurfaceKind>> = {
  FD_Floor: "floor",
  FD_Wall: "wall",
  FD_Paint: "paint",
  FD_Metal: "prop",
  FD_Solid: "prop",
  FD_Mark: "mark",
  FD_Roof: "roof",
  FD_Lamp: "lamp",
};

/** The model's own metals are near-black; these keep players readable. */
const SURFACE_COLORS: Readonly<Record<string, number>> = {
  NO_DarkMetal: 0x3a465e,
  NO_PanelMetal: 0x515f7a,
  NO_FloorPlate: 0x343e52,
};

/** Panels wider than this are dimmed; thin strips are what should glow. */
const WIDE_NEON_METERS = 0.22;

const VERTEX_HEADER = /* glsl */ `
  varying vec3 vArenaPos;
  varying vec3 vArenaNormal;
  #ifdef ARENA_NEON
    attribute float neonWidth;
    varying float vNeonWidth;
  #endif
`;

const FRAGMENT_HEADER = /* glsl */ `
  varying vec3 vArenaPos;
  varying vec3 vArenaNormal;
  uniform sampler2D uContact;
  #ifdef ARENA_NEON
    varying float vNeonWidth;
  #endif
  ${ZONE_GLSL}
  // Anti-aliased line at every whole number of x; fades out before it shimmers.
  float seam(float x, float width) {
    float w = fwidth(x);
    float d = abs(fract(x - 0.5) - 0.5);
    return (1.0 - smoothstep(width, width + w * 1.5, d)) *
      (1.0 - smoothstep(0.12, 0.45, w));
  }
  #ifdef ARENA_INDOORS
    // Warm pools under the rows of lamps; spacing as in build_freight_depot.py.
    float lampPool(vec3 p, vec3 n) {
      vec2 toLamp = vec2(mod(p.z, 8.0) - 4.0, mod(p.x, 10.5) - 5.25);
      float pool = exp(-dot(toLamp * vec2(0.24, 0.34), toLamp * vec2(0.24, 0.34)));
      float below = smoothstep(5.5, 4.4, p.y);
      return pool * below * (0.45 + 0.55 * max(n.y, 0.0));
    }
  #endif
  // Steepness of the folds in a container's side, -1 to 1.
  float ribSlope(float s) {
    float p = fract(s);
    float fold = smoothstep(0.1, 0.16, p) - smoothstep(0.28, 0.34, p) -
      smoothstep(0.6, 0.66, p) + smoothstep(0.78, 0.84, p);
    return fold * (1.0 - smoothstep(0.1, 0.4, fwidth(s)));
  }
`;

const FRAGMENT_COLOR = /* glsl */ `
  vec3 arenaN = normalize(vArenaNormal);
  bool facesUp = abs(arenaN.y) > 0.7;
  vec2 surfaceUv = facesUp
    ? vArenaPos.xz
    : vec2(abs(arenaN.x) > abs(arenaN.z) ? vArenaPos.z : vArenaPos.x, vArenaPos.y);
  #ifdef ARENA_INDOORS
    float zoneAmount = 0.5 * smoothstep(5.0, 24.0, abs(vArenaPos.z));
  #else
    float zoneAmount = smoothstep(7.0, 20.0, length(vArenaPos.xz));
  #endif
  vec3 zone = zoneColor(vArenaPos.xz);
  float grime = valueNoise(surfaceUv * 0.55) * 0.6 + valueNoise(surfaceUv * 2.7) * 0.4;

  #ifdef ARENA_LAMP
    vec3 lampColor = diffuseColor.rgb;
    diffuseColor.rgb = vec3(0.01);
  #elif defined(ARENA_MARK)
    // Worn through in places.
    diffuseColor.rgb *= 0.7 + 0.4 * grime;
  #elif defined(ARENA_NEON)
    diffuseColor.rgb = vec3(0.02);
  #elif defined(ARENA_TRIM)
    diffuseColor.rgb = mix(diffuseColor.rgb, zone * 0.8, zoneAmount);
    diffuseColor.rgb *= 0.78 + 0.3 * grime;
  #else
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.6 + zone), 0.3 * zoneAmount);
    diffuseColor.rgb *= 0.72 + 0.5 * grime;
  #endif

  #if defined(ARENA_WALL) || defined(ARENA_FLOOR)
    #ifdef ARENA_FLOOR
      #ifdef ARENA_INDOORS
        vec2 panel = surfaceUv / 4.0;
      #else
        vec2 panel = surfaceUv / 2.0;
      #endif
    #else
      #ifdef ARENA_INDOORS
        // Tall sheets side by side, not courses of blocks.
        vec2 panel = facesUp ? surfaceUv / 2.0 : surfaceUv / vec2(2.0, 3.28);
      #else
        vec2 panel = facesUp ? surfaceUv / 2.0 : surfaceUv / vec2(3.0, 1.5);
        if (!facesUp) panel.x += 0.5 * mod(floor(panel.y), 2.0);
      #endif
    #endif
    diffuseColor.rgb *= 0.88 + 0.24 * hash21(floor(panel) + 7.0);
    float gap = max(seam(panel.x, 0.006), seam(panel.y, 0.008));
    // A lit edge just beside each gap makes the panels look bevelled.
    float edge = max(seam(panel.x + 0.014, 0.004), seam(panel.y + 0.02, 0.005));
    diffuseColor.rgb *= 1.0 + 0.35 * edge;
    diffuseColor.rgb *= 1.0 - 0.62 * gap;
  #endif

  #ifdef ARENA_PAINT
    if (!facesUp) {
      float inFold = fract(surfaceUv.x / 0.3);
      float sunk = smoothstep(0.16, 0.28, inFold) * (1.0 - smoothstep(0.66, 0.78, inFold));
      diffuseColor.rgb *= 1.0 - 0.18 * sunk * (1.0 - smoothstep(0.1, 0.4, fwidth(surfaceUv.x / 0.3)));
    }
  #endif

  #if !defined(ARENA_FLOOR) && !defined(ARENA_MARK) && !defined(ARENA_ROOF) && !defined(ARENA_LAMP)
    if (!facesUp) {
      // Streaks running down, and dirt collecting at the foot.
      float streak = valueNoise(vec2(surfaceUv.x * 5.0, surfaceUv.y * 0.35));
      diffuseColor.rgb *= 1.0 - 0.22 * smoothstep(0.55, 0.95, streak);
      diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.8, vArenaPos.y));
    }
  #endif

  vec2 contact = texture2D(uContact, vArenaPos.xz / 64.0 + 0.5).rg;
  float onGround = 1.0 - smoothstep(0.12, 0.3, abs(vArenaPos.y));
  float onDeck = 1.0 - smoothstep(0.12, 0.3, abs(vArenaPos.y - 4.5));
  float occlusion = arenaN.y > 0.7 ? contact.r * onGround + contact.g * onDeck : 0.0;
  diffuseColor.rgb *= 1.0 - 0.72 * smoothstep(0.0, 0.55, occlusion);
`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
  #ifdef ARENA_FLOOR
    // Worn patches catch a little more light.
    roughnessFactor = mix(0.54, 0.82, smoothstep(0.2, 0.75, grime));
  #else
    roughnessFactor = clamp(roughnessFactor + (grime - 0.5) * 0.35, 0.2, 1.0);
  #endif
`;

const FRAGMENT_NORMAL = /* glsl */ `
  #ifdef ARENA_PAINT
    if (!facesUp) {
      vec3 across = abs(arenaN.x) > abs(arenaN.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      float slope = ribSlope(surfaceUv.x / 0.3) * 0.75;
      normal = normalize(normal + mat3(viewMatrix) * across * slope);
    }
  #endif
`;

const FRAGMENT_EMISSIVE = /* glsl */ `
  #ifdef ARENA_LAMP
    totalEmissiveRadiance = lampColor * 2.4;
  #elif defined(ARENA_INDOORS)
    #ifdef ARENA_MARK
      // Bright paint must not glow like a light.
      const float POOL = 0.5;
    #else
      const float POOL = 1.7;
    #endif
    totalEmissiveRadiance += diffuseColor.rgb *
      (vec3(1.0, 0.78, 0.5) * lampPool(vArenaPos, arenaN) * POOL + zone * zoneAmount * 0.12);
  #elif defined(ARENA_NEON)
    // Neon takes its corner's colour; the centre stays the model's own.
    vec3 tube = mix(normalize(emissive + 0.02) * 1.1, zone, zoneAmount);
    float brightness = dot(tube, vec3(0.2126, 0.7152, 0.0722));
    // Even glow across hues, without pushing any of them to white.
    totalEmissiveRadiance = tube * clamp(1.05 / brightness, 1.0, 3.4);
    if (vNeonWidth > 0.5) {
      float flow = 0.5 + 0.5 * sin(vArenaPos.y * 9.0 + valueNoise(surfaceUv * 1.5) * 5.0);
      totalEmissiveRadiance *= 0.15 + 0.045 * flow;
    }
  #else
  // The corner's neon spilling onto nearby surfaces.
  totalEmissiveRadiance += diffuseColor.rgb * zone * zoneAmount *
    (0.35 * exp(-vArenaPos.y * 0.45) + 0.12);
  #endif
`;

function surfaceKind(meshName: string, materialName: string): SurfaceKind {
  const depotSurface = DEPOT_SURFACES[materialName];
  if (depotSurface) {
    return depotSurface;
  }
  if (materialName.startsWith("NO_Neon")) {
    return "neon";
  }
  if (materialName === "NO_TrimOrange") {
    return "trim";
  }
  if (materialName === "NO_FloorPlate") {
    return "floor";
  }
  return meshName.startsWith("Structure_") ? "wall" : "prop";
}

/** Marks each triangle as a thin strip (0) or a wide glowing panel (1). */
export function markWideNeon(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const result = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const position = result.getAttribute("position");
  const wide = new Float32Array(position.count);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    const longest = Math.max(
      a.distanceTo(b),
      b.distanceTo(c),
      c.distanceTo(a)
    );
    const doubleArea = cross
      .subVectors(b, a)
      .cross(c.clone().sub(a))
      .length();
    // Height over the longest side is how wide the panel is.
    const width = longest > 0 ? doubleArea / longest : 0;
    wide.fill(width > WIDE_NEON_METERS ? 1 : 0, i, i + 3);
  }
  result.setAttribute("neonWidth", new THREE.BufferAttribute(wide, 1));
  return result;
}

/** Paints the untextured arena in the shader: it has no UVs to texture. */
export class ArenaSurfaceStyler {
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly isIndoors: boolean;
  private readonly styled = new Map<string, THREE.Material>();

  constructor({ zones, isIndoors }: ArenaTheme) {
    this.isIndoors = isIndoors;
    this.uniforms = {
      ...createZoneUniforms(zones),
      uContact: { value: null },
    };
  }

  /** Returns the material to use; props and walls need different versions. */
  style(material: THREE.Material, meshName: string): THREE.Material {
    if (!(material instanceof THREE.MeshStandardMaterial)) {
      return material;
    }
    const kind = surfaceKind(meshName, material.name);
    const key = `${material.uuid}:${kind}`;
    const existing = this.styled.get(key);
    if (existing) {
      return existing;
    }

    const result = material.clone();
    this.styled.set(key, result);
    const color = SURFACE_COLORS[material.name];
    if (color !== undefined) {
      result.color.setHex(color);
      result.metalness = 0.18;
      result.roughness = 0.66;
    }
    if (kind === "mark") {
      // Paint lies on its surface without flickering.
      result.polygonOffset = true;
      result.polygonOffsetFactor = -2;
      result.polygonOffsetUnits = -2;
    }
    const define =
      `#define ARENA_${kind.toUpperCase()}\n` +
      (this.isIndoors ? "#define ARENA_INDOORS\n" : "");
    result.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = define + shader.vertexShader
        .replace("#include <common>", `#include <common>\n${VERTEX_HEADER}`)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vArenaPos = (modelMatrix * vec4(position, 1.0)).xyz;
          vArenaNormal = mat3(modelMatrix) * normal;
          #ifdef ARENA_NEON
            vNeonWidth = neonWidth;
          #endif`
        );
      shader.fragmentShader =
        define +
        shader.fragmentShader
          .replace("#include <common>", `#include <common>\n${FRAGMENT_HEADER}`)
          .replace(
            "#include <color_fragment>",
            `#include <color_fragment>\n${FRAGMENT_COLOR}`
          )
          .replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGHNESS}`
          )
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>\n${FRAGMENT_NORMAL}`
          )
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>\n${FRAGMENT_EMISSIVE}`
          );
    };
    result.customProgramCacheKey = () => `arena-${kind}-${this.isIndoors}`;
    return result;
  }

  bake(colliders: readonly THREE.Mesh[]): void {
    this.uniforms.uContact.value = bakeContactShadows(colliders);
  }

  dispose(): void {
    (this.uniforms.uContact.value as THREE.Texture | null)?.dispose();
    this.uniforms.uContact.value = null;
    this.styled.clear();
  }
}
