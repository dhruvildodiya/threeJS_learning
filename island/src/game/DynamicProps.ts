import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

export class DynamicPropsManager {
  private scene: THREE.Scene;
  private physics: PhysicsWorld;
  public meshes: THREE.Object3D[] = [];

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene;
    this.physics = physics;
  }

  public spawnIslandProps(sampleGroundY: (x: number, z: number) => number): void {
    // Crates placed on verified flat ground (beach, lighthouse plateau, ruins, outpost)
    const crateCoords: [number, number, number][] = [
      [11.5, 13.5, 0.72],
      [12.4, 14.3, 0.62],
      [-8.5, 22.0, 0.7],
      [6.0, -21.0, 0.68],
      [-24.5, -11.5, 0.7],
    ];
    for (const [x, z, size] of crateCoords) {
      const y = sampleGroundY(x, z);
      this.createCrate(new THREE.Vector3(x, y + size * 0.5 + 0.15, z), size);
    }

    // Barrels
    const barrelCoords: [number, number][] = [
      [10.2, 16.5],
      [-11.2, 20.5],
      [7.4, -22.4],
      [-1.0, 27.0],
    ];
    for (const [x, z] of barrelCoords) {
      const y = sampleGroundY(x, z);
      this.createBarrel(new THREE.Vector3(x, y + 0.45 + 0.15, z));
    }

    // Bouncy beach balls
    const ballCoords: [number, number, number][] = [
      [8.5, 14.5, 0.32],
      [-9.5, 19.0, 0.28],
    ];
    for (const [x, z, radius] of ballCoords) {
      const y = sampleGroundY(x, z);
      this.createBeachBall(new THREE.Vector3(x, y + radius + 0.2, z), radius);
    }
  }

  private createCrate(pos: THREE.Vector3, size = 0.7): void {
    const halfSize = size * 0.5;
    const group = new THREE.Group();

    const boxMat = new THREE.MeshStandardMaterial({
      color: 0x9b6b43,
      roughness: 0.8,
      metalness: 0.05,
    });
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), boxMat);
    boxMesh.castShadow = true;
    boxMesh.receiveShadow = true;
    group.add(boxMesh);

    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0x3e3127,
      roughness: 0.9,
      metalness: 0.2,
    });
    const edgeThickness = size * 0.08;
    const edgeGeomH = new THREE.BoxGeometry(size * 1.02, edgeThickness, edgeThickness);
    const edgeTop = new THREE.Mesh(edgeGeomH, edgeMat);
    edgeTop.position.set(0, halfSize, halfSize);
    group.add(edgeTop);

    const edgeBottom = new THREE.Mesh(edgeGeomH, edgeMat);
    edgeBottom.position.set(0, -halfSize, halfSize);
    group.add(edgeBottom);

    group.position.copy(pos);
    this.scene.add(group);
    this.meshes.push(group);

    this.physics.addDynamicBox(
      group,
      new THREE.Vector3(halfSize, halfSize, halfSize),
      pos,
      12.0,
      0.15,
      0.75
    );
  }

  private createBarrel(pos: THREE.Vector3, radius = 0.32, height = 0.82): void {
    const halfHeight = height * 0.5;
    const group = new THREE.Group();

    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x7a4e28,
      roughness: 0.75,
      metalness: 0.05,
    });
    const barrelMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.92, radius * 0.92, height, 14),
      barrelMat
    );
    barrelMesh.castShadow = true;
    barrelMesh.receiveShadow = true;
    group.add(barrelMesh);

    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x222224,
      roughness: 0.5,
      metalness: 0.6,
    });
    const ringGeom = new THREE.CylinderGeometry(radius * 0.94, radius * 0.94, height * 0.08, 14);
    for (const ry of [halfHeight * 0.65, 0, -halfHeight * 0.65]) {
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.y = ry;
      group.add(ring);
    }

    group.position.copy(pos);
    this.scene.add(group);
    this.meshes.push(group);

    this.physics.addDynamicCylinder(group, halfHeight, radius, pos, 15.0, 0.2, 0.65);
  }

  private createBeachBall(pos: THREE.Vector3, radius = 0.28): void {
    const group = new THREE.Group();
    const ballMat = new THREE.MeshStandardMaterial({
      color: 0xe65100,
      roughness: 0.35,
      metalness: 0.1,
    });
    const sphereMesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12), ballMat);
    sphereMesh.castShadow = true;
    sphereMesh.receiveShadow = true;
    group.add(sphereMesh);

    group.position.copy(pos);
    this.scene.add(group);
    this.meshes.push(group);

    this.physics.addDynamicSphere(group, radius, pos, 3.5, 0.65, 0.45);
  }
}
