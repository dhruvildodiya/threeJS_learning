import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import islandModelUrl from '../island.glb?url';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { InputManager } from './game/InputManager';
import { SoundEffects } from './game/SoundEffects';
import { Player } from './game/Player';
import { BoatController } from './game/BoatController';
import { FollowCamera } from './game/FollowCamera';
import { Collectibles } from './game/Collectibles';
import { InteractionManager } from './game/InteractionManager';
import { DynamicPropsManager } from './game/DynamicProps';
import { GameHUD } from './game/GameHUD';
import { createWorldWater, type WaterSystem } from './world/WaterShaders';

// Enable BVH-accelerated raycasting globally for fast terrain/camera/boat queries
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const physics = new PhysicsWorld();
await physics.init();

const canvas = document.querySelector<HTMLCanvasElement>('#webgl');
const loadingOverlay = document.querySelector<HTMLDivElement>('#loading');
const loadingText = document.querySelector<HTMLDivElement>('#loading-text');

if (!canvas) {
  throw new Error('Canvas #webgl not found');
}

// Scene & Atmosphere
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x6ca3c9);
scene.fog = new THREE.FogExp2(0x6ca3c9, 0.0032);

// Camera & Renderer
const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.05,
  1000
);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Environment IBL
const pmremGenerator = new THREE.PMREMGenerator(renderer);
scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

// Lighting
const ambientLight = new THREE.AmbientLight(0xfffaed, 0.7);
scene.add(ambientLight);

const hemiLight = new THREE.HemisphereLight(0xbadcfb, 0x4a6b42, 0.9);
hemiLight.position.set(0, 50, 0);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff8e7, 2.4);
sunLight.position.set(45, 65, 35);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(4096, 4096);
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 220;
const shadowExtent = 75;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
sunLight.shadow.bias = -0.0001;
sunLight.shadow.normalBias = 0.08;
scene.add(sunLight);
scene.add(sunLight.target);

const shadowTexelSize = (shadowExtent * 2) / 4096;
function updateSunShadowCenter(focus: THREE.Vector3): void {
  const sx = Math.round(focus.x / shadowTexelSize) * shadowTexelSize;
  const sy = Math.round(focus.y / shadowTexelSize) * shadowTexelSize;
  const sz = Math.round(focus.z / shadowTexelSize) * shadowTexelSize;
  sunLight.target.position.set(sx, sy, sz);
  sunLight.position.set(sx + 45, sy + 68, sz + 35);
  sunLight.target.updateMatrixWorld();
}

// Systems
const input = new InputManager(canvas);
const sfx = new SoundEffects();

let player: Player | null = null;
let boatController: BoatController | null = null;
let followCamera: FollowCamera | null = null;
let collectibles: Collectibles | null = null;
let interaction: InteractionManager | null = null;
let hud: GameHUD | null = null;
let waterSystem: WaterSystem | null = null;

// Loading Manager & GLTFLoader
const loadingManager = new THREE.LoadingManager(
  () => {
    if (loadingOverlay) {
      loadingOverlay.classList.add('hidden');
      setTimeout(() => loadingOverlay.remove(), 500);
    }
  },
  (_url, loaded, total) => {
    if (loadingText && total > 0) {
      loadingText.textContent = `Loading Island World (${Math.round((loaded / total) * 100)}%)...`;
    }
  },
  (err) => {
    console.error('Error loading island.glb:', err);
    if (loadingText) {
      loadingText.textContent = 'Failed to load model. Check console.';
      loadingText.style.color = '#ef4444';
    }
  }
);

const loader = new GLTFLoader(loadingManager);
loader.load(islandModelUrl, (gltf) => {
  const model = gltf.scene;
  const walkableMeshes: THREE.Object3D[] = [];

  const isCharacterNode = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (
        cur.name.startsWith('CHR_') ||
        cur.name.startsWith('Armature_') ||
        cur.name.startsWith('Keeper_')
      ) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  };

  model.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (isCharacterNode(mesh)) {
        // SkinnedMesh in character uses its own PBR materials
        return;
      }

      // Subtle bump relief from base albedo map for sharper cliffs, grass, and timber
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        const std = m as THREE.MeshStandardMaterial;
        std.flatShading = false;
        if (std.map && !std.bumpMap) {
          std.bumpMap = std.map;
          std.bumpScale = 0.08;
        }
        std.needsUpdate = true;
      });

      walkableMeshes.push(mesh);
    }
  });

  // Extract the Blender-rigged Explorer character before building environment colliders
  const keeperObj = model.getObjectByName('CHR_Keeper_Root');

  scene.add(model);
  model.updateMatrixWorld(true);

  if (keeperObj) {
    scene.attach(keeperObj);
  } else {
    console.error('CHR_Keeper_Root not found in island.glb');
  }

  // Build BVH trees & Rapier Trimesh colliders for static island meshes only
  const bvhGeometries = new Set<THREE.BufferGeometry>();
  walkableMeshes.forEach((obj) => {
    const mesh = obj as THREE.Mesh;
    const geom = mesh.geometry;
    if (geom && !bvhGeometries.has(geom) && geom.attributes.position) {
      geom.computeBoundsTree();
      bvhGeometries.add(geom);
    }
    physics.addTrimeshCollider(mesh);
  });

  // Ground sampling helper using BVH raycast
  const groundRaycaster = new THREE.Raycaster();
  (groundRaycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
  const downVec = new THREE.Vector3(0, -1, 0);
  const sampleGroundY = (x: number, z: number): number => {
    groundRaycaster.set(new THREE.Vector3(x, 45, z), downVec);
    groundRaycaster.far = 90;
    const hits = groundRaycaster.intersectObjects(walkableMeshes, true);
    return hits.length > 0 ? hits[0].point.y : 0;
  };

  // Water shaders (Ocean, Sloped River, Waterfall & Splash Pool)
  waterSystem = createWorldWater(scene, model);

  // Spawn dynamic physics props (crates, barrels, beach balls)
  const dynamicProps = new DynamicPropsManager(scene, physics);
  dynamicProps.spawnIslandProps(sampleGroundY);

  if (keeperObj) {
    player = new Player(keeperObj as THREE.Group, input, sfx, gltf.animations);
    player.setupPhysics(physics);
    player.setWalkableObjects(walkableMeshes);

    boatController = new BoatController(scene, sfx);
    boatController.setObstacleObjects(walkableMeshes);

    followCamera = new FollowCamera(camera, input);
    followCamera.setOccluders(walkableMeshes);
    followCamera.snapToTarget(player.group.position);

    collectibles = new Collectibles(scene, sfx, sampleGroundY);
    interaction = new InteractionManager(
      player,
      input,
      sfx,
      collectibles,
      scene,
      sampleGroundY,
      boatController
    );
    hud = new GameHUD(interaction, collectibles, sfx);
  }
});

// Window Resize Handler
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
});

// Main Game Loop
let lastTime = performance.now();

function animate(): void {
  requestAnimationFrame(animate);

  const currentTime = performance.now();
  const delta = Math.min((currentTime - lastTime) / 1000, 0.1);
  lastTime = currentTime;
  const elapsed = currentTime / 1000;

  if (input.consumeMute()) {
    sfx.toggleMute();
  }

  physics.step(delta);

  if (waterSystem) {
    waterSystem.update(elapsed);
  }

  if (boatController && boatController.isSailing && followCamera) {
    followCamera.baseDistance = 7.5;
    followCamera.targetHeightOffset = 1.2;
    boatController.update(delta, input, elapsed);
    followCamera.update(boatController.position, delta);

    if (player) {
      player.update(delta, followCamera.yaw);
    }
    updateSunShadowCenter(boatController.position);
  } else if (player && followCamera) {
    followCamera.baseDistance = 5.4;
    followCamera.targetHeightOffset = 1.6;
    if (boatController) {
      boatController.update(delta, input, elapsed);
    }
    player.update(delta, followCamera.yaw);
    followCamera.update(player.group.position, delta);
    updateSunShadowCenter(player.group.position);
  }

  if (collectibles) {
    collectibles.update(elapsed);
  }

  if (interaction) {
    interaction.update(delta);
  }

  if (hud) {
    hud.update();
  }

  renderer.render(scene, camera);
}
animate();
