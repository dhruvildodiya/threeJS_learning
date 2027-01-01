import * as THREE from "three";
import type { ArenaTheme } from "./arenaThemes";

export function setupLighting(
  scene: THREE.Scene,
  { light }: ArenaTheme
): THREE.Group {
  const lightGroup = new THREE.Group();
  lightGroup.name = "ArenaLighting";

  const hemiLight = new THREE.HemisphereLight(
    light.fromAbove,
    light.fromBelow,
    light.ambient
  );
  hemiLight.position.set(0, 25, 0);
  lightGroup.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(light.key, light.keyIntensity);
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

  const fill = new THREE.DirectionalLight(light.fill, light.fillIntensity);
  fill.position.set(-20, 12, -16);
  lightGroup.add(fill);

  const centre = new THREE.PointLight(
    light.centre,
    light.centreIntensity,
    32,
    1.5
  );
  centre.position.set(0, 7, 0);
  lightGroup.add(centre);

  scene.add(lightGroup);
  return lightGroup;
}
