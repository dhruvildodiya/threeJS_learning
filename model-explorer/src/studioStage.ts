import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type ViewportTheme = 'midnight' | 'charcoal' | 'light';

interface ThemePreset {
  edgeColor: string;
  gridCenter: number;
  gridLines: number;
  shadowOpacity: number;
  exposure: number;
  envIntensity: number;
}

const THEME_PRESETS: Record<ViewportTheme, ThemePreset> = {
  midnight: {
    edgeColor: '#101319',
    gridCenter: 0x3b4454,
    gridLines: 0x202631,
    shadowOpacity: 0.36,
    exposure: 1.08,
    envIntensity: 1.2,
  },
  charcoal: {
    edgeColor: '#22262e',
    gridCenter: 0x525a6a,
    gridLines: 0x343a46,
    shadowOpacity: 0.3,
    exposure: 1.1,
    envIntensity: 1.15,
  },
  light: {
    edgeColor: '#dce3ec',
    gridCenter: 0x94a3b8,
    gridLines: 0xcbd5e1,
    shadowOpacity: 0.16,
    exposure: 1.12,
    envIntensity: 1.0,
  },
};

export interface StudioStage {
  setTheme(theme: ViewportTheme): void;
  setGridVisible(visible: boolean): void;
  isGridVisible(): boolean;
  fitToModel(maxDim: number): void;
}

export function createStudioStage(scene: THREE.Scene, renderer: THREE.WebGLRenderer): StudioStage {
  // Studio IBL Environment (gives crisp metallic/PBR reflections)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.035).texture;
  scene.environment = envTexture;
  pmremGenerator.dispose();

  // 3-Point + Hemisphere Studio Lighting
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.55);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
  keyLight.position.set(5, 8, 6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xbfdbfe, 0.9);
  fillLight.position.set(-6, 4, 4);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xe0f2fe, 1.6);
  rimLight.position.set(-2, 6, -7);
  scene.add(rimLight);

  // Studio Floor Group (Shadow Catcher + Optional Grid)
  const floorGroup = new THREE.Group();
  floorGroup.name = 'studio-floor';
  scene.add(floorGroup);

  // Soft Ground Shadow Catcher (transparent everywhere except shadows)
  const shadowMat = new THREE.ShadowMaterial({ opacity: THEME_PRESETS.midnight.shadowOpacity });
  const shadowPlane = new THREE.Mesh(new THREE.CircleGeometry(18, 64), shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.receiveShadow = true;
  floorGroup.add(shadowPlane);

  // Optional Reference Grid (off by default for clean studio look)
  let gridVisible = false;
  let grid = new THREE.GridHelper(24, 24, 0x3b4454, 0x202631);
  grid.position.y = 0.002;
  grid.visible = gridVisible;
  floorGroup.add(grid);

  let currentTheme: ViewportTheme = 'midnight';
  let currentStageScale = 1;

  const applyTheme = (theme: ViewportTheme) => {
    currentTheme = theme;
    const preset = THEME_PRESETS[theme];

    document.body.dataset.theme = theme;
    scene.fog = new THREE.Fog(preset.edgeColor, 14 * currentStageScale, 32 * currentStageScale);
    scene.environmentIntensity = preset.envIntensity;
    renderer.toneMappingExposure = preset.exposure;
    shadowMat.opacity = preset.shadowOpacity;

    floorGroup.remove(grid);
    grid.dispose();
    grid = new THREE.GridHelper(24, 24, preset.gridCenter, preset.gridLines);
    grid.position.y = 0.002;
    grid.visible = gridVisible;
    floorGroup.add(grid);
  };

  applyTheme('midnight');

  return {
    setTheme(theme: ViewportTheme) {
      applyTheme(theme);
    },
    setGridVisible(visible: boolean) {
      gridVisible = visible;
      grid.visible = visible;
    },
    isGridVisible() {
      return gridVisible;
    },
    fitToModel(maxDim: number) {
      currentStageScale = Math.max(maxDim / 3, 0.5);
      floorGroup.scale.setScalar(currentStageScale);

      const shadowExtent = Math.max(maxDim * 2.2, 4);
      keyLight.position.set(shadowExtent, shadowExtent * 1.5, shadowExtent * 1.1);
      keyLight.shadow.camera.left = -shadowExtent;
      keyLight.shadow.camera.right = shadowExtent;
      keyLight.shadow.camera.top = shadowExtent;
      keyLight.shadow.camera.bottom = -shadowExtent;
      keyLight.shadow.camera.near = 0.1;
      keyLight.shadow.camera.far = shadowExtent * 6;
      keyLight.shadow.camera.updateProjectionMatrix();

      const preset = THEME_PRESETS[currentTheme];
      scene.fog = new THREE.Fog(preset.edgeColor, 14 * currentStageScale, 32 * currentStageScale);
    },
  };
}
