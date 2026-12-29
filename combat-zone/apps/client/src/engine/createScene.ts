import * as THREE from "three";

/** Haze colour, shared by the fog and the horizon. */
export const SCENE_BACKGROUND_HEX = 0x141d33;

export function createScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE_BACKGROUND_HEX);
  scene.fog = new THREE.FogExp2(SCENE_BACKGROUND_HEX, 0.012);
  return scene;
}
