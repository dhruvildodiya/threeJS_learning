import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

const LEVELS = 5;
const THRESHOLD = 0.9;
const STRENGTH = 0.55;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DOWNSAMPLE = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uSource;
  uniform vec2 uTexel;
  uniform float uThreshold;
  vec3 fetch(vec2 offset) {
    vec3 c = min(texture2D(uSource, vUv + offset * uTexel).rgb, vec3(8.0));
    float brightness = max(c.r, max(c.g, c.b));
    // Only the first level cuts off everything that is not a light.
    return c * (uThreshold > 0.0
      ? max(brightness - uThreshold, 0.0) / max(brightness, 1e-4)
      : 1.0);
  }
  void main() {
    gl_FragColor = vec4(
      fetch(vec2(0.0)) * 0.5 +
      (fetch(vec2(-1.0)) + fetch(vec2(1.0)) +
       fetch(vec2(1.0, -1.0)) + fetch(vec2(-1.0, 1.0))) * 0.125, 1.0);
  }
`;

const UPSAMPLE = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uSource;
  uniform vec2 uTexel;
  void main() {
    vec3 sum = vec3(0.0);
    sum += texture2D(uSource, vUv + vec2(-2.0, 0.0) * uTexel).rgb;
    sum += texture2D(uSource, vUv + vec2(2.0, 0.0) * uTexel).rgb;
    sum += texture2D(uSource, vUv + vec2(0.0, -2.0) * uTexel).rgb;
    sum += texture2D(uSource, vUv + vec2(0.0, 2.0) * uTexel).rgb;
    sum += texture2D(uSource, vUv + vec2(-1.0, 1.0) * uTexel).rgb * 2.0;
    sum += texture2D(uSource, vUv + vec2(1.0, 1.0) * uTexel).rgb * 2.0;
    sum += texture2D(uSource, vUv + vec2(-1.0, -1.0) * uTexel).rgb * 2.0;
    sum += texture2D(uSource, vUv + vec2(1.0, -1.0) * uTexel).rgb * 2.0;
    gl_FragColor = vec4(sum / 12.0, 1.0);
  }
`;

const COMBINE = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uGlow;
  uniform float uStrength;
  void main() {
    gl_FragColor = vec4(
      texture2D(uScene, vUv).rgb + texture2D(uGlow, vUv).rgb * uStrength, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function material(
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  extra: THREE.ShaderMaterialParameters = {}
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...extra,
  });
}

/**
 * Glow for bright surfaces. Shrinks the picture step by step, then adds the
 * steps back together. Several times cheaper than UnrealBloomPass, which also
 * blends into the multisampled buffer and forces a second resolve.
 */
export class GlowPipeline {
  private readonly sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: 4,
    resolveDepthBuffer: false,
  });
  private readonly mips = Array.from(
    { length: LEVELS },
    () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      })
  );
  private readonly down = material(DOWNSAMPLE, {
    uSource: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: 0 },
  });
  private readonly up = material(
    UPSAMPLE,
    { uSource: { value: null }, uTexel: { value: new THREE.Vector2() } },
    { blending: THREE.AdditiveBlending, transparent: true }
  );
  private readonly combine = material(COMBINE, {
    uScene: { value: this.sceneTarget.texture },
    uGlow: { value: this.mips[0].texture },
    uStrength: { value: STRENGTH },
  });
  private readonly quad = new FullScreenQuad();
  private readonly size = new THREE.Vector2();

  setSize(renderer: THREE.WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.size);
    this.sceneTarget.setSize(this.size.x, this.size.y);
    this.mips.forEach((mip, i) => {
      const divisor = 2 ** (i + 1);
      mip.setSize(
        Math.max(1, Math.round(this.size.x / divisor)),
        Math.max(1, Math.round(this.size.y / divisor))
      );
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ): void {
    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(scene, camera);

    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    let source = this.sceneTarget;
    this.mips.forEach((mip, i) => {
      this.down.uniforms.uThreshold.value = i === 0 ? THRESHOLD : 0;
      this.draw(renderer, this.down, source, mip);
      source = mip;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      this.draw(renderer, this.up, this.mips[i], this.mips[i - 1]);
    }
    renderer.setRenderTarget(null);
    this.quad.material = this.combine;
    this.quad.render(renderer);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.sceneTarget.dispose();
    for (const mip of this.mips) {
      mip.dispose();
    }
    this.down.dispose();
    this.up.dispose();
    this.combine.dispose();
    this.quad.dispose();
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    pass: THREE.ShaderMaterial,
    source: THREE.WebGLRenderTarget,
    target: THREE.WebGLRenderTarget
  ): void {
    pass.uniforms.uSource.value = source.texture;
    pass.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
    this.quad.material = pass;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }
}
