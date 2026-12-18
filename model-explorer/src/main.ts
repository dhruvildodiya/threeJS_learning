import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { extractGeometryInfo, pickMeshAtPointer } from './inspector';
import {
  computeFocusPose,
  disposeObject,
  frameObject,
  loadModelFromFiles,
  type FocusPose,
} from './modelLoader';
import {
  createScatterController,
  type ScatterAxis,
  type ScatterController,
  type ScatterGranularity,
} from './scatter';
import { createStudioStage, type ViewportTheme } from './studioStage';
import './style.css';

const canvas = document.getElementById('viewport') as HTMLCanvasElement;
const fileInput = document.getElementById('model-input') as HTMLInputElement;
const statusEl = document.getElementById('model-status') as HTMLDivElement;
const dropOverlay = document.getElementById('drop-overlay') as HTMLDivElement;

const scatterSlider = document.getElementById('scatter-slider') as HTMLInputElement;
const scatterValue = document.getElementById('scatter-value') as HTMLSpanElement;
const scatterResetBtn = document.getElementById('scatter-reset') as HTMLButtonElement;
const granularityButtons = document.querySelectorAll<HTMLButtonElement>('[data-granularity]');
const axisButtons = document.querySelectorAll<HTMLButtonElement>('[data-axis]');

const infoCard = document.getElementById('info-card') as HTMLDivElement;
const infoNameEl = document.getElementById('info-name') as HTMLHeadingElement;
const infoColorDot = document.getElementById('info-color-dot') as HTMLSpanElement;
const infoTrianglesEl = document.getElementById('info-triangles') as HTMLSpanElement;
const infoVerticesEl = document.getElementById('info-vertices') as HTMLSpanElement;
const infoDimensionsEl = document.getElementById('info-dimensions') as HTMLSpanElement;
const infoMaterialsEl = document.getElementById('info-materials') as HTMLSpanElement;
const infoCloseBtn = document.getElementById('info-close') as HTMLButtonElement;
const themeDotButtons = document.querySelectorAll<HTMLButtonElement>('.theme-dot');
const gridToggleBtn = document.getElementById('grid-toggle') as HTMLButtonElement;

// Renderer
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Scene & Studio Stage
const scene = new THREE.Scene();
const studioStage = createStudioStage(scene, renderer);

// Camera
const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.set(4, 3, 5);

// Controls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.set(0, 0.5, 0);
controls.update();

themeDotButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const theme = btn.dataset.theme as ViewportTheme | undefined;
    if (!theme) return;
    themeDotButtons.forEach((b) => b.classList.toggle('active', b === btn));
    studioStage.setTheme(theme);
  });
});

gridToggleBtn.addEventListener('click', () => {
  const next = !studioStage.isGridVisible();
  studioStage.setGridVisible(next);
  gridToggleBtn.classList.toggle('active', next);
});

// Root group where uploaded models will be mounted
const modelRoot = new THREE.Group();
modelRoot.name = 'model-root';
scene.add(modelRoot);

// Multi-part demo assembly so scatter works immediately on load
function createDemoAssembly(): THREE.Group {
  const demo = new THREE.Group();
  demo.name = 'demo-assembly';

  const core = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.9, 0.9),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.3, metalness: 0.2 })
  );
  core.position.set(0, 0.8, 0);

  const topCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.55, 0.3, 24),
    new THREE.MeshStandardMaterial({ color: 0x60a5fa, roughness: 0.25, metalness: 0.4 })
  );
  topCap.position.set(0, 1.45, 0);

  const basePlate = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.2, 1.4),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.5 })
  );
  basePlate.position.set(0, 0.1, 0);

  const sideWingLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.65, 0.65),
    new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.35, metalness: 0.2 })
  );
  sideWingLeft.position.set(-0.65, 0.8, 0);

  const sideWingRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.65, 0.65),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.2 })
  );
  sideWingRight.position.set(0.65, 0.8, 0);

  for (const part of [core, topCap, basePlate, sideWingLeft, sideWingRight]) {
    part.castShadow = true;
    part.receiveShadow = true;
    demo.add(part);
  }

  return demo;
}

let activeModelName = '';
let activeGranularity: ScatterGranularity = 'meshes';
let activeAxis: ScatterAxis = 'radial';
let scatterController: ScatterController | null = null;

const raycaster = new THREE.Raycaster();
let selectedMesh: THREE.Mesh | null = null;
let selectionHelper: THREE.BoxHelper | null = null;
let cameraGoal: FocusPose | null = null;

const cardBox = new THREE.Box3();
const cardAnchor = new THREE.Vector3();

controls.addEventListener('start', () => {
  cameraGoal = null;
});

function updateFloatingCardPosition(): void {
  if (!selectedMesh || infoCard.classList.contains('hidden')) return;

  selectedMesh.updateWorldMatrix(true, false);
  cardBox.setFromObject(selectedMesh);
  if (cardBox.isEmpty()) return;

  cardBox.getCenter(cardAnchor);
  cardAnchor.y = THREE.MathUtils.lerp(cardAnchor.y, cardBox.max.y, 0.45);
  cardAnchor.project(camera);

  if (cardAnchor.z > 1) {
    infoCard.style.opacity = '0';
    infoCard.style.pointerEvents = 'none';
    return;
  }

  const screenX = (cardAnchor.x * 0.5 + 0.5) * window.innerWidth;
  const screenY = (-cardAnchor.y * 0.5 + 0.5) * window.innerHeight;

  const cardWidth = infoCard.offsetWidth || 260;
  const cardHeight = infoCard.offsetHeight || 190;
  const margin = 12;

  // Prefer placing to the right of the geometry; flip left if near right edge
  let left = screenX + 24;
  if (left + cardWidth + margin > window.innerWidth) {
    left = screenX - cardWidth - 24;
  }
  left = THREE.MathUtils.clamp(left, margin, window.innerWidth - cardWidth - margin);

  const top = THREE.MathUtils.clamp(
    screenY - cardHeight * 0.5,
    margin,
    window.innerHeight - cardHeight - margin
  );

  infoCard.style.opacity = '1';
  infoCard.style.pointerEvents = 'auto';
  infoCard.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
}

function clearSelection(): void {
  selectedMesh = null;
  cameraGoal = null;
  if (selectionHelper) {
    scene.remove(selectionHelper);
    selectionHelper.dispose();
    selectionHelper = null;
  }
  infoCard.classList.add('hidden');
}

function selectMesh(mesh: THREE.Mesh | null): void {
  if (!mesh) {
    clearSelection();
    return;
  }

  selectedMesh = mesh;
  if (selectionHelper) {
    selectionHelper.setFromObject(mesh);
  } else {
    selectionHelper = new THREE.BoxHelper(mesh, 0x60a5fa);
    scene.add(selectionHelper);
  }

  const info = extractGeometryInfo(mesh);
  infoNameEl.textContent = info.name;
  infoNameEl.title = info.name;
  infoTrianglesEl.textContent = info.triangles.toLocaleString();
  infoVerticesEl.textContent = info.vertices.toLocaleString();
  infoDimensionsEl.textContent = `${info.dimensions.x.toFixed(2)} × ${info.dimensions.y.toFixed(2)} × ${info.dimensions.z.toFixed(2)}`;
  infoMaterialsEl.textContent = info.materialNames.join(', ');
  infoMaterialsEl.title = info.materialNames.join(', ');

  if (info.primaryColor) {
    infoColorDot.style.backgroundColor = info.primaryColor;
    infoColorDot.classList.remove('hidden');
  } else {
    infoColorDot.classList.add('hidden');
  }

  infoCard.classList.remove('hidden');

  // Float & zoom camera smoothly toward the clicked geometry
  cameraGoal = computeFocusPose(mesh, camera, controls);
  updateFloatingCardPosition();
}

function updatePartCountStatus(): void {
  if (!activeModelName || !scatterController) return;
  const partCount = scatterController.getPartCount();
  setStatus(`${activeModelName} (${partCount} ${partCount === 1 ? 'part' : 'parts'})`);
}

function initScatterForModel(target: THREE.Object3D): void {
  scatterController = createScatterController(target);
  scatterController.setGranularity(activeGranularity);
  scatterController.setAxis(activeAxis);
  scatterController.setAmount(0);
  scatterSlider.value = '0';
  scatterValue.textContent = '0%';
}

const demoModel = createDemoAssembly();
modelRoot.add(demoModel);
studioStage.fitToModel(frameObject(demoModel, camera, controls));
initScatterForModel(demoModel);

function setStatus(message: string, isError = false): void {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
}

async function handleFiles(files: File[]): Promise<void> {
  if (files.length === 0) return;
  const label = files.length === 1 ? files[0].name : `${files.length} files`;
  setStatus(`Loading ${label}...`);
  try {
    const { gltf, mainFileName } = await loadModelFromFiles(files);
    clearSelection();

    for (const child of [...modelRoot.children]) {
      disposeObject(child);
      modelRoot.remove(child);
    }

    modelRoot.add(gltf.scene);
    studioStage.fitToModel(frameObject(gltf.scene, camera, controls));
    initScatterForModel(gltf.scene);

    activeModelName = mainFileName;
    updatePartCountStatus();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load model.';
    setStatus(message, true);
  }
}

scatterSlider.addEventListener('input', () => {
  const value = parseFloat(scatterSlider.value);
  scatterController?.setAmount(value);
  scatterValue.textContent = `${Math.round(value * 100)}%`;
  selectionHelper?.update();
});

scatterResetBtn.addEventListener('click', () => {
  scatterController?.reset();
  scatterSlider.value = '0';
  scatterValue.textContent = '0%';
  selectionHelper?.update();
});

granularityButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.granularity as ScatterGranularity | undefined;
    if (!next) return;
    activeGranularity = next;
    granularityButtons.forEach((b) => b.classList.toggle('active', b === btn));
    clearSelection();
    scatterController?.setGranularity(next);
    updatePartCountStatus();
  });
});

axisButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.axis as ScatterAxis | undefined;
    if (!next) return;
    activeAxis = next;
    axisButtons.forEach((b) => b.classList.toggle('active', b === btn));
    scatterController?.setAxis(next);
    selectionHelper?.update();
  });
});

// Click-to-inspect raycasting (ignore orbit drags)
let pointerDownPos: { x: number; y: number } | null = null;

canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 0) {
    pointerDownPos = { x: e.clientX, y: e.clientY };
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !pointerDownPos) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  pointerDownPos = null;

  if (dx * dx + dy * dy > 25) return; // dragged, not clicked

  const hitMesh = pickMeshAtPointer(e.clientX, e.clientY, canvas, camera, modelRoot, raycaster);
  selectMesh(hitMesh);
});

infoCloseBtn.addEventListener('click', () => {
  clearSelection();
});

fileInput.addEventListener('change', () => {
  const files = fileInput.files ? Array.from(fileInput.files) : [];
  if (files.length > 0) {
    void handleFiles(files);
    fileInput.value = '';
  }
});

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length === 0) {
    return dataTransfer.files ? Array.from(dataTransfer.files) : [];
  }

  const collected: File[] = [];

  const readEntry = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      // Attach relative path for nested texture lookup
      const relPath = prefix ? `${prefix}/${file.name}` : file.name;
      Object.defineProperty(file, 'webkitRelativePath', { value: relPath });
      collected.push(file);
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const childEntries: FileSystemEntry[] = [];
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        if (batch.length === 0) break;
        childEntries.push(...batch);
      }
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of childEntries) {
        await readEntry(child, nextPrefix);
      }
    }
  };

  for (const entry of entries) {
    await readEntry(entry);
  }
  return collected;
}

// Drag & Drop support
let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth += 1;
  dropOverlay.classList.remove('hidden');
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
});

window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropOverlay.classList.add('hidden');
  }
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');

  if (e.dataTransfer) {
    void collectDroppedFiles(e.dataTransfer).then((files) => handleFiles(files));
  }
});

// Resize Handling
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Render Loop
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (cameraGoal) {
    const t = 1 - Math.exp(-7 * dt);
    camera.position.lerp(cameraGoal.position, t);
    controls.target.lerp(cameraGoal.target, t);
    camera.near = THREE.MathUtils.lerp(camera.near, cameraGoal.near, t);
    camera.updateProjectionMatrix();

    // Temporarily disable damping so OrbitControls doesn't accumulate residual velocity during flight
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;

    const posDone = camera.position.distanceToSquared(cameraGoal.position) < 1e-6;
    const targetDone = controls.target.distanceToSquared(cameraGoal.target) < 1e-6;
    if (posDone && targetDone) {
      cameraGoal = null;
    }
  } else {
    controls.update();
  }

  updateFloatingCardPosition();
  renderer.render(scene, camera);
}

animate();
