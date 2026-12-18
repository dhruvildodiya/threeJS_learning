import * as THREE from "three";

export function createCamera(aspect: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 250);
  camera.position.set(22, 16, 22);
  camera.lookAt(0, 1.5, 0);
  return camera;
}
