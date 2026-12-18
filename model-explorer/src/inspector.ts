import * as THREE from 'three';

export interface GeometryInfo {
  mesh: THREE.Mesh;
  name: string;
  triangles: number;
  vertices: number;
  dimensions: THREE.Vector3;
  materialNames: string[];
  primaryColor: string | null;
  visible: boolean;
}

export function extractGeometryInfo(mesh: THREE.Mesh): GeometryInfo {
  const geo = mesh.geometry;
  const posAttr = geo.getAttribute('position');
  const indexAttr = geo.getIndex();

  const vertices = posAttr ? posAttr.count : 0;
  const triangles = indexAttr
    ? Math.floor(indexAttr.count / 3)
    : Math.floor(vertices / 3);

  mesh.updateWorldMatrix(true, false);
  const box = new THREE.Box3().setFromObject(mesh);
  const dimensions = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());

  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const materialNames = materials
    .filter((m): m is THREE.Material => Boolean(m))
    .map((m) => m.name || m.type);

  let primaryColor: string | null = null;
  const firstMat = materials[0] as THREE.MeshStandardMaterial | undefined;
  if (firstMat && 'color' in firstMat && firstMat.color instanceof THREE.Color) {
    primaryColor = `#${firstMat.color.getHexString()}`;
  }

  return {
    mesh,
    name: mesh.name || 'Unnamed Geometry',
    triangles,
    vertices,
    dimensions,
    materialNames: materialNames.length > 0 ? materialNames : ['None'],
    primaryColor,
    visible: mesh.visible,
  };
}

export function pickMeshAtPointer(
  clientX: number,
  clientY: number,
  domElement: HTMLElement,
  camera: THREE.Camera,
  root: THREE.Object3D,
  raycaster: THREE.Raycaster
): THREE.Mesh | null {
  const rect = domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );

  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(root.children, true);

  for (const hit of hits) {
    if (hit.object instanceof THREE.Mesh && hit.object.visible) {
      return hit.object;
    }
  }
  return null;
}
