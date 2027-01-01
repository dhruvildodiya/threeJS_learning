import * as THREE from "three";
import type { ArenaTheme } from "./arenaThemes";
import { ZONE_GLSL, createZoneUniforms } from "./arenaZones";

const MOTE_COUNT = 260;

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    // Rotation only, pinned to the far plane: the sky never gets closer.
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  varying vec3 vDirection;
  uniform float uTime;
  uniform vec3 uHaze;
  ${ZONE_GLSL}

  // One ring of towers. Returns colour in rgb and coverage in a.
  vec4 skyline(vec2 polar, float columns, float base, float range, float seed, vec3 body) {
    float x = polar.x * columns;
    float id = floor(x);
    float across = fract(x);
    float h = hash21(vec2(id, seed));
    float height = base + range * h * h;
    float inside = step(0.04 + 0.12 * hash21(vec2(id, seed + 3.0)), across) *
      step(across, 0.97);
    if (polar.y > height || inside < 0.5) {
      return vec4(0.0);
    }
    vec2 cell = vec2(across * 7.0, polar.y * 95.0);
    vec2 cellId = floor(cell);
    vec2 cellUv = fract(cell);
    float pane = step(0.2, cellUv.x) * step(cellUv.x, 0.8) *
      step(0.25, cellUv.y) * step(cellUv.y, 0.75);
    float lit = step(0.8, hash21(cellId + vec2(id * 13.7, seed)));
    vec3 windowColor = mix(vec3(1.0, 0.72, 0.38), vec3(0.5, 0.8, 1.0),
      step(0.55, hash21(cellId.yx + id)));
    vec3 color = body + windowColor * pane * lit * 0.42;
    // Red beacon on the tallest roofs.
    float beacon = step(0.6, h) * smoothstep(0.012, 0.0, height - polar.y) *
      smoothstep(0.1, 0.0, abs(across - 0.5)) * step(0.5, fract(uTime * 0.4 + h * 7.0));
    return vec4(color + vec3(1.0, 0.08, 0.05) * beacon, 1.0);
  }

  void main() {
    vec3 d = normalize(vDirection);
    float up = max(d.y, 0.0);
    vec2 polar = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)));

    vec3 zone = zoneColor(d.xz * 20.0);
    vec3 color = mix(vec3(0.022, 0.034, 0.075), vec3(0.004, 0.007, 0.02), smoothstep(0.0, 0.8, up));
    color += (uHaze + zone * 0.11) * exp(-up * 4.5);

    vec2 starUv = d.xz / (0.35 + up) * 130.0;
    float star = hash21(floor(starUv));
    float point = smoothstep(0.32, 0.05, length(fract(starUv) - 0.5));
    color += vec3(0.75, 0.85, 1.0) * point * step(0.994, star) * smoothstep(0.15, 0.5, up) *
      (0.35 + 0.3 * sin(uTime * 1.7 + star * 900.0));

    vec2 cloudUv = d.xz / (0.18 + up) * 1.6 + vec2(uTime * 0.012, 0.0);
    float cloud = valueNoise(cloudUv) * 0.6 + valueNoise(cloudUv * 2.3) * 0.4;
    color = mix(color, vec3(0.035, 0.045, 0.085) + zone * 0.05,
      smoothstep(0.5, 0.85, cloud) * 0.7 * smoothstep(0.0, 0.2, up));

    vec4 far = skyline(polar, 90.0, 0.16, 0.34, 1.0, vec3(0.022, 0.032, 0.066) + zone * 0.03);
    color = mix(color, far.rgb, far.a);
    vec4 near = skyline(polar + vec2(0.37, 0.0), 46.0, 0.1, 0.36, 9.0, vec3(0.007, 0.011, 0.026));
    color = mix(color, near.rgb, near.a);
    color += (uHaze * 0.7 + zone * 0.06) * exp(-up * 9.0);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** City skyline, stars and drifting dust around the arena. */
export class NightSky {
  private readonly scene: THREE.Scene;
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly motes: THREE.Points<
    THREE.BufferGeometry,
    THREE.PointsMaterial
  >;
  private time = 0;

  constructor(scene: THREE.Scene, theme: ArenaTheme) {
    this.scene = scene;
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 16),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        uniforms: {
          ...createZoneUniforms(theme.zones),
          uTime: { value: 0 },
          uHaze: { value: new THREE.Color(theme.haze) },
        },
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    this.sky.name = "NightSky";
    this.sky.frustumCulled = false;
    // After the opaque arena, so hidden sky pixels cost nothing.
    this.sky.renderOrder = 1;

    const positions = new Float32Array(MOTE_COUNT * 3);
    for (let i = 0; i < MOTE_COUNT; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 60;
      positions[i * 3 + 1] = 0.3 + Math.random() * 7;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 60;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.motes = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: 0xbcd4ff,
        size: 0.035,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.motes.name = "DustMotes";
    scene.add(this.sky, this.motes);
  }

  setMotesVisible(visible: boolean): void {
    this.motes.visible = visible;
  }

  update(deltaSeconds: number): void {
    this.time += deltaSeconds;
    this.sky.material.uniforms.uTime.value = this.time;
    this.motes.rotation.y = this.time * 0.006;
    this.motes.position.y = Math.sin(this.time * 0.2) * 0.3;
  }

  dispose(): void {
    this.scene.remove(this.sky, this.motes);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.motes.geometry.dispose();
    this.motes.material.dispose();
  }
}
