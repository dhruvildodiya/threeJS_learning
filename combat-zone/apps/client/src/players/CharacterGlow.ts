import * as THREE from "three";

export const OPPONENT_GLOW = new THREE.Color(0xff0510);
export const TEAMMATE_GLOW = new THREE.Color(0x0fe05a);
/** Bright enough for the glow effect to pick up on high graphics. */
const RIM_STRENGTH = 2.2;
const OUTLINE_STRENGTH = 1.4;
/** Of the height of the screen, so a far opponent stands out as well. */
const OUTLINE_WIDTH = 0.0028;

/**
 * A bright edge around a character, so it never blends into the arena: red for
 * opponents, green for teammates. It is part of the body, so walls hide it.
 */
export class CharacterGlow {
  private readonly rim = { value: RIM_STRENGTH };
  private readonly outlines: THREE.SkinnedMesh[] = [];

  constructor(
    model: THREE.Object3D,
    private readonly color: THREE.Color = OPPONENT_GLOW
  ) {
    const outline = createOutlineMaterial(color);
    const bodies: THREE.SkinnedMesh[] = [];
    model.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh) {
        bodies.push(child);
      }
    });
    for (const body of bodies) {
      for (const material of [body.material].flat()) {
        this.addRim(material);
      }
      const shell = new THREE.SkinnedMesh(body.geometry, outline);
      shell.name = "CharacterOutline";
      shell.bind(body.skeleton, body.bindMatrix);
      body.add(shell);
      this.outlines.push(shell);
    }
  }

  /** Off for the dead, so nobody shoots at a body. */
  setVisible(isVisible: boolean): void {
    this.rim.value = isVisible ? RIM_STRENGTH : 0;
    for (const outline of this.outlines) {
      outline.visible = isVisible;
    }
  }

  private addRim(material: THREE.Material): void {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = this.rim;
      shader.uniforms.uRimColor = { value: this.color };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uRim;
          uniform vec3 uRimColor;`
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          float facing = abs(dot(normal, normalize(vViewPosition)));
          totalEmissiveRadiance += uRimColor * uRim * pow(1.0 - facing, 3.0);`
        );
    };
    material.customProgramCacheKey = () => "character-rim";
  }
}

/** The back of a slightly larger body, which only shows around its edge. */
function createOutlineMaterial(color: THREE.Color): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    color: color.clone().multiplyScalar(OUTLINE_STRENGTH),
    side: THREE.BackSide,
    fog: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vec2 outward = (projectionMatrix * vec4(transformedNormal, 0.0)).xy;
      outward.x *= projectionMatrix[1][1] / projectionMatrix[0][0];
      outward = normalize(outward + 1e-5) * ${(OUTLINE_WIDTH * 2).toFixed(5)};
      outward.x *= projectionMatrix[0][0] / projectionMatrix[1][1];
      gl_Position.xy += outward * gl_Position.w;`
    );
  };
  material.customProgramCacheKey = () => "character-outline";
  return material;
}
