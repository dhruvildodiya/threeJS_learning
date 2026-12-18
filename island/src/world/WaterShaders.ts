import * as THREE from 'three';

export interface WaterSystem {
  update: (elapsed: number) => void;
}

const HEIGHTMAP_EXTENT = 40.0;
const HEIGHTMAP_MIN_Y = -8.0;
const HEIGHTMAP_MAX_Y = 24.0;

/**
 * Bakes a 64x64 terrain heightmap below the suspension bridge height so the
 * river shader can clip cleanly at shorelines and draw animated foam around rocks.
 */
function bakeTerrainHeightmap(islandRoot: THREE.Object3D): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const raycaster = new THREE.Raycaster();
  (raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);

  islandRoot.updateMatrixWorld(true);

  for (let row = 0; row < size; row++) {
    const v = row / (size - 1);
    const z = THREE.MathUtils.lerp(-HEIGHTMAP_EXTENT, HEIGHTMAP_EXTENT, v);
    for (let col = 0; col < size; col++) {
      const u = col / (size - 1);
      const x = THREE.MathUtils.lerp(-HEIGHTMAP_EXTENT, HEIGHTMAP_EXTENT, u);

      // Start below the bridge deck (~6.2m) so overhanging planks don't mask the riverbed
      origin.set(x, 6.2, z);
      raycaster.set(origin, down);
      const hits = raycaster.intersectObject(islandRoot, true);

      let y = HEIGHTMAP_MIN_Y;
      if (hits.length > 0) {
        y = hits[0].point.y;
      }

      const normY = THREE.MathUtils.clamp(
        (y - HEIGHTMAP_MIN_Y) / (HEIGHTMAP_MAX_Y - HEIGHTMAP_MIN_Y),
        0,
        1
      );
      const byteVal = Math.round(normY * 255);
      const idx = (row * size + col) * 4;
      data[idx] = byteVal;
      data[idx + 1] = byteVal;
      data[idx + 2] = byteVal;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createWorldWater(scene: THREE.Scene, islandRoot: THREE.Object3D): WaterSystem {
  // 1. Surrounding Ocean Disk (Y = -0.15)
  const oceanGeom = new THREE.CircleGeometry(280, 72);
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDeepColor: { value: new THREE.Color(0x0d4466) },
      uShallowColor: { value: new THREE.Color(0x1b6d96) },
      uSkyColor: { value: new THREE.Color(0x6ca3c9) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyColor;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 uv = vWorldPos.xz * 0.14;
        float n = noise(uv + vec2(uTime * 0.12, uTime * 0.08)) * 0.6
                + noise(uv * 2.3 - vec2(uTime * 0.16, uTime * 0.1)) * 0.4;
        vec3 col = mix(uDeepColor, uShallowColor, n);

        float dist = length(vWorldPos.xz);
        float fogFactor = smoothstep(70.0, 260.0, dist);
        col = mix(col, uSkyColor, fogFactor * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
  oceanMesh.position.y = 0.25;
  scene.add(oceanMesh);

  // 2. Full Sloped Island River Shader
  const heightMap = bakeTerrainHeightmap(islandRoot);
  const riverMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(45, 65, 35).normalize() },
      uDeepColor: { value: new THREE.Color(0x093642) },
      uShallowColor: { value: new THREE.Color(0x1c7b8c) },
      uFoamColor: { value: new THREE.Color(0xdcf8fa) },
      uSkyColor: { value: new THREE.Color(0x6ca3c9) },
      uHeightMap: { value: heightMap },
      uExtent: { value: HEIGHTMAP_EXTENT },
      uMinY: { value: HEIGHTMAP_MIN_Y },
      uMaxY: { value: HEIGHTMAP_MAX_Y },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vSlopeFactor;

      // Elevation profile matching the 80x island river gorge from bridge (x = -34) to bay (x >= 10)
      float getRiverHeight(float x) {
        float t = clamp((x + 34.0) / 44.0, 0.0, 1.0);
        float smoothT = t * t * (3.0 - 2.0 * t);
        return mix(5.4, 0.55, smoothT);
      }

      void main() {
        vec3 pos = position;
        float baseH = getRiverHeight(pos.x);

        float t = clamp((pos.x + 34.0) / 44.0, 0.0, 1.0);
        vSlopeFactor = 1.0 - t;

        float w1 = sin(pos.x * 0.42 + pos.z * 0.30 - uTime * 2.5) * 0.09;
        float w2 = cos(pos.x * 0.65 - pos.z * 0.48 - uTime * 1.8) * 0.06;
        pos.y = baseH + w1 + w2;

        float eps = 0.5;
        float slopeDx = (getRiverHeight(pos.x + eps) - getRiverHeight(pos.x - eps)) / (2.0 * eps);
        float dx = slopeDx
                 + cos(pos.x * 0.42 + pos.z * 0.30 - uTime * 2.5) * 0.42 * 0.09
                 - sin(pos.x * 0.65 - pos.z * 0.48 - uTime * 1.8) * 0.65 * 0.06;
        float dz = cos(pos.x * 0.42 + pos.z * 0.30 - uTime * 2.5) * 0.30 * 0.09
                 + sin(pos.x * 0.65 - pos.z * 0.48 - uTime * 1.8) * 0.48 * 0.06;
        vec3 localNormal = normalize(vec3(-dx, 1.0, -dz));

        vLocalPos = pos;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vNormal = normalize(mat3(modelMatrix) * localNormal);

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyColor;
      uniform sampler2D uHeightMap;
      uniform float uExtent;
      uniform float uMinY;
      uniform float uMaxY;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying float vSlopeFactor;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float voronoiCaustics(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float minDist = 1.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = vec2(hash21(n + g), hash21(n + g + 17.3));
            o = 0.5 + 0.42 * sin(uTime * 1.4 + 6.2831 * o);
            vec2 r = g + o - f;
            minDist = min(minDist, dot(r, r));
          }
        }
        return sqrt(minDist);
      }

      void main() {
        float radius = length(vLocalPos.xz);
        if (radius > 37.5) discard;

        vec2 hmUV = (vLocalPos.xz + uExtent) / (2.0 * uExtent);
        float hmNorm = texture2D(uHeightMap, clamp(hmUV, 0.0, 1.0)).r;
        float terrainY = mix(uMinY, uMaxY, hmNorm);
        float waterDepth = vLocalPos.y - terrainY;
        if (waterDepth < -0.08) discard;

        vec2 flowDir = normalize(vec2(0.88, -0.47));
        float speedBoost = 1.0 + vSlopeFactor * 0.65;

        vec2 uv1 = vLocalPos.xz * 0.20 - flowDir * (uTime * 0.55 * speedBoost);
        vec2 uv2 = vLocalPos.xz * 0.36 - flowDir * (uTime * 0.90 * speedBoost) + vec2(3.1, 1.7);

        float n1 = noise(uv1);
        float n2 = noise(uv2);
        float caustics = voronoiCaustics(vLocalPos.xz * 0.25 - flowDir * (uTime * 0.45 * speedBoost));

        float pattern = n1 * 0.48 + n2 * 0.32 + caustics * 0.25;

        float shallowMix = smoothstep(2.6, 0.0, waterDepth);
        vec3 baseWater = mix(
          uDeepColor,
          uShallowColor,
          clamp(smoothstep(0.20, 0.64, pattern) + vSlopeFactor * 0.18 + shallowMix * 0.45, 0.0, 1.0)
        );

        float shoreWave = sin(waterDepth * 3.2 - uTime * 3.0 + n1 * 4.0) * 0.5 + 0.5;
        float shoreFoam = smoothstep(1.3, 0.05, waterDepth) * (0.55 + 0.45 * shoreWave);
        float crestFoam = smoothstep(0.76, 0.90, pattern) * (0.4 + vSlopeFactor * 0.25);
        float totalFoam = clamp(max(shoreFoam * 0.78, crestFoam), 0.0, 1.0);

        vec3 color = mix(baseWater, uFoamColor, totalFoam);

        vec3 N = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
        color = mix(color, uSkyColor, fresnel * 0.42);

        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 64.0);
        color += vec3(1.0, 0.97, 0.9) * spec * 0.45;

        float shoreAlpha = smoothstep(-0.08, 0.65, waterDepth);
        float rimAlpha = smoothstep(37.5, 34.0, radius);
        float depthOpacity = mix(0.78, 0.94, smoothstep(0.0, 2.5, waterDepth));

        gl_FragColor = vec4(color, depthOpacity * shoreAlpha * rimAlpha);
      }
    `,
  });

  const riverGeom = new THREE.PlaneGeometry(76, 76, 128, 128);
  riverGeom.rotateX(-Math.PI / 2);
  const riverMesh = new THREE.Mesh(riverGeom, riverMat);
  riverMesh.name = 'RiverShaderPlane';
  riverMesh.renderOrder = 2;
  scene.add(riverMesh);

  // 3. Upper Pool Waterfall & Splash Shader near the Northern Cliff/Ruins
  const wfMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uWaterColor: { value: new THREE.Color(0x1f8ea3) },
      uDeepColor: { value: new THREE.Color(0x0c4a5c) },
      uFoamColor: { value: new THREE.Color(0xe6fcff) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float pulse = sin(uv.y * 18.0 + uTime * 9.0 + uv.x * 6.0) * 0.12;
        pos += normal * pulse;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uWaterColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 streakUV1 = vec2(vUv.x * 9.0, vUv.y * 4.5 + uTime * 2.1);
        vec2 streakUV2 = vec2(vUv.x * 16.0 + 2.3, vUv.y * 7.0 + uTime * 3.0);
        float streaks = noise(streakUV1) * 0.6 + noise(streakUV2) * 0.4;

        vec3 col = mix(uDeepColor, uWaterColor, smoothstep(0.25, 0.72, streaks));
        float streakFoam = smoothstep(0.58, 0.85, streaks);
        float topFoam = smoothstep(0.80, 0.98, vUv.y);
        float bottomFoam = smoothstep(0.28, 0.02, vUv.y);
        float foam = clamp(max(streakFoam * 0.85, max(topFoam, bottomFoam)), 0.0, 1.0);
        col = mix(col, uFoamColor, foam);

        float sideAlpha = smoothstep(0.0, 0.20, vUv.x) * smoothstep(1.0, 0.80, vUv.x);
        float vertAlpha = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
        gl_FragColor = vec4(col, 0.92 * sideAlpha * vertAlpha);
      }
    `,
  });

  const wfWidth = 3.8;
  const wfHeight = 7.4;
  const wfGeom = new THREE.PlaneGeometry(wfWidth, wfHeight, 16, 24);
  const posAttr = wfGeom.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    const t = (wfHeight / 2 - y) / wfHeight;
    posAttr.setZ(i, Math.pow(t, 0.75) * 1.9);
  }
  wfGeom.computeVertexNormals();

  // Positioned flush against the Ruins cliff wall pouring into the upper pool
  const wfMesh = new THREE.Mesh(wfGeom, wfMat);
  wfMesh.position.set(-22.3, 13.2, -20.6);
  wfMesh.rotation.y = Math.atan2(0.047, -0.022);
  wfMesh.renderOrder = 3;
  scene.add(wfMesh);

  const splashMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uWaterColor: { value: new THREE.Color(0x166d7e) },
      uFoamColor: { value: new THREE.Color(0xe6fcff) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uWaterColor;
      uniform vec3 uFoamColor;
      varying vec2 vUv;

      void main() {
        vec2 centered = vUv * 2.0 - 1.0;
        float dist = length(centered);
        if (dist > 1.0) discard;

        float ring1 = sin(dist * 22.0 - uTime * 5.0) * 0.5 + 0.5;
        float ring2 = sin(dist * 14.0 - uTime * 3.4 + 1.5) * 0.5 + 0.5;
        float foamRings = smoothstep(0.55, 0.92, ring1 * 0.6 + ring2 * 0.4);
        float coreFoam = smoothstep(0.45, 0.05, dist);
        float foam = clamp(max(coreFoam * 0.85, foamRings * (1.0 - dist)), 0.0, 1.0);
        vec3 col = mix(uWaterColor, uFoamColor, foam);
        float alpha = smoothstep(1.0, 0.25, dist) * (0.65 + 0.35 * foam);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const splashGeom = new THREE.CircleGeometry(3.4, 32);
  splashGeom.rotateX(-Math.PI / 2);
  const splashMesh = new THREE.Mesh(splashGeom, splashMat);
  splashMesh.position.set(-20.75, 9.75, -20.18);
  splashMesh.renderOrder = 3;
  scene.add(splashMesh);

  return {
    update(elapsed: number) {
      oceanMat.uniforms.uTime.value = elapsed;
      riverMat.uniforms.uTime.value = elapsed;
      wfMat.uniforms.uTime.value = elapsed;
      splashMat.uniforms.uTime.value = elapsed;
    },
  };
}
