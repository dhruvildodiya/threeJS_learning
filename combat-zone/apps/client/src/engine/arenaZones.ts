import * as THREE from "three";

/** Corner colours, matching the spawn names in the arena model. */
export const ZONE_COLORS = {
  northEast: 0x18d4ff,
  northWest: 0x5480ff,
  southWest: 0xff6a1f,
  southEast: 0xffe3b8,
} as const;

export function createZoneUniforms(): Record<string, THREE.IUniform> {
  return {
    uZoneNE: { value: new THREE.Color(ZONE_COLORS.northEast) },
    uZoneNW: { value: new THREE.Color(ZONE_COLORS.northWest) },
    uZoneSW: { value: new THREE.Color(ZONE_COLORS.southWest) },
    uZoneSE: { value: new THREE.Color(ZONE_COLORS.southEast) },
  };
}

/** GLSL shared by the arena surfaces and the sky so their colours agree. */
export const ZONE_GLSL = /* glsl */ `
  uniform vec3 uZoneNE;
  uniform vec3 uZoneNW;
  uniform vec3 uZoneSW;
  uniform vec3 uZoneSE;
  vec3 zoneColor(vec2 xz) {
    float east = smoothstep(-3.0, 3.0, xz.x);
    float south = smoothstep(-3.0, 3.0, xz.y);
    return mix(mix(uZoneNW, uZoneNE, east), mix(uZoneSW, uZoneSE, east), south);
  }
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
`;
