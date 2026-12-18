import * as THREE from "three";

const SCENE_BACKGROUND_HEX = 0x090d16;

export function createScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE_BACKGROUND_HEX);
  scene.fog = new THREE.FogExp2(SCENE_BACKGROUND_HEX, 0.015);
  return scene;
}
