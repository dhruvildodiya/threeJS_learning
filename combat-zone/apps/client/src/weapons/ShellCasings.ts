import * as THREE from "three";

const POOL_SIZE = 36;
const LIFETIME_SECONDS = 4;
const SHRINK_SECONDS = 0.4;
const GRAVITY = 9.8;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

interface Casing {
  active: boolean;
  life: number;
  size: number;
  floorY: number;
  hasLanded: boolean;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly rotation: THREE.Euler;
  readonly spin: THREE.Vector3;
}

/** Ejected brass: one instanced draw call, bouncing on a known floor height. */
export class ShellCasings {
  private readonly scene: THREE.Scene;
  private readonly mesh: THREE.InstancedMesh;
  private readonly pool: Casing[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private nextIndex = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.mesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.0055, 0.0065, 0.03, 7),
      new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.55 }),
      POOL_SIZE
    );
    this.mesh.name = "ShellCasings";
    this.mesh.frustumCulled = false;
    for (let i = 0; i < POOL_SIZE; i++) {
      this.mesh.setMatrixAt(i, HIDDEN);
      this.mesh.setColorAt(i, this.color.setHex(0xffffff));
      this.pool.push({
        active: false,
        life: 0,
        size: 1,
        floorY: 0,
        hasLanded: false,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        spin: new THREE.Vector3(),
      });
    }
    scene.add(this.mesh);
  }

  eject(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    floorY: number,
    color: number,
    size: number
  ): void {
    const index = this.nextIndex;
    this.nextIndex = (index + 1) % POOL_SIZE;
    const casing = this.pool[index];
    casing.active = true;
    casing.life = LIFETIME_SECONDS;
    casing.size = size;
    casing.floorY = floorY + 0.006 * size;
    casing.hasLanded = false;
    casing.position.copy(position);
    casing.velocity.copy(velocity);
    casing.rotation.set(Math.random() * 6, Math.random() * 6, Math.PI / 2);
    casing.spin.set(
      (Math.random() - 0.5) * 30,
      (Math.random() - 0.5) * 30,
      (Math.random() - 0.5) * 20
    );
    this.mesh.setColorAt(index, this.color.setHex(color));
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  update(
    deltaSeconds: number,
    onLand: (position: THREE.Vector3, size: number) => void
  ): void {
    let changed = false;
    for (let i = 0; i < POOL_SIZE; i++) {
      const casing = this.pool[i];
      if (!casing.active) {
        continue;
      }
      changed = true;
      casing.life -= deltaSeconds;
      if (casing.life <= 0) {
        casing.active = false;
        this.mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      const { position, velocity, rotation, spin } = casing;
      velocity.y -= GRAVITY * deltaSeconds;
      position.addScaledVector(velocity, deltaSeconds);
      rotation.x += spin.x * deltaSeconds;
      rotation.y += spin.y * deltaSeconds;
      rotation.z += spin.z * deltaSeconds;
      if (position.y <= casing.floorY && velocity.y < 0) {
        position.y = casing.floorY;
        if (!casing.hasLanded) {
          casing.hasLanded = true;
          onLand(position, casing.size);
        }
        velocity.set(velocity.x * 0.5, velocity.y * -0.35, velocity.z * 0.5);
        spin.multiplyScalar(0.5);
        if (velocity.y < 0.35) {
          velocity.set(0, 0, 0);
          spin.set(0, 0, 0);
          rotation.set(0, rotation.y, Math.PI / 2);
        }
      }
      const size = casing.size * Math.min(1, casing.life / SHRINK_SECONDS);
      this.mesh.setMatrixAt(
        i,
        this.matrix.compose(
          position,
          this.quaternion.setFromEuler(rotation),
          this.scale.setScalar(size)
        )
      );
    }
    if (changed) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      this.pool[i].active = false;
      this.mesh.setMatrixAt(i, HIDDEN);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
