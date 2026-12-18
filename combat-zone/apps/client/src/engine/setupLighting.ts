import * as THREE from "three";

export function setupLighting(scene: THREE.Scene): THREE.Group {
  const lightGroup = new THREE.Group();
  lightGroup.name = "ArenaLighting";

  const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.9);
  hemiLight.position.set(0, 25, 0);
  lightGroup.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.35);
  keyLight.position.set(18, 28, 14);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 90;
  keyLight.shadow.camera.left = -32;
  keyLight.shadow.camera.right = 32;
  keyLight.shadow.camera.top = 32;
  keyLight.shadow.camera.bottom = -32;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.06;
  lightGroup.add(keyLight);

  const cyanFill = new THREE.DirectionalLight(0x38bdf8, 0.45);
  cyanFill.position.set(-20, 12, -16);
  lightGroup.add(cyanFill);

  const magentaRim = new THREE.PointLight(0xe879f9, 12, 32, 1.5);
  magentaRim.position.set(0, 7, 0);
  lightGroup.add(magentaRim);

  scene.add(lightGroup);
  return lightGroup;
}
