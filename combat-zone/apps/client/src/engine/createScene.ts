import * as THREE from "three";
import type { ArenaTheme } from "./arenaThemes";

export function createScene({ haze, fogDensity }: ArenaTheme): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(haze);
  scene.fog = new THREE.FogExp2(haze, fogDensity);
  return scene;
}
