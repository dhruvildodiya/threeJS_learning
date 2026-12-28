import * as THREE from "three";
import type { RaycastHit } from "../physics/PhysicsWorld";

interface PooledImpact {
  group: THREE.Group;
  remainingSeconds: number;
}

interface PooledSpark {
  mesh: THREE.Mesh;
  remainingSeconds: number;
}

interface PooledTracer {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  direction: THREE.Vector3;
  totalDistance: number;
  traveledDistance: number;
}

const IMPACT_POOL_SIZE = 48;
const IMPACT_LIFETIME_SECONDS = 3.5;
const IMPACT_FADE_SECONDS = 0.6;
const SPARK_POOL_SIZE = 24;
const SPARK_LIFETIME_SECONDS = 0.18;
const MUZZLE_FLASH_POOL_SIZE = 12;
const MUZZLE_FLASH_LIFETIME_SECONDS = 0.065;
const TRACER_POOL_SIZE = 32;
const TRACER_SPEED = 140;

export class WeaponEffectsManager {
  private readonly scene: THREE.Scene;
  private readonly decalCoreGeometry: THREE.BufferGeometry;
  private readonly decalCoreMaterial: THREE.MeshBasicMaterial;
  private readonly decalRingGeometry: THREE.BufferGeometry;
  private readonly decalRingMaterial: THREE.MeshBasicMaterial;
  private readonly sparkGeometry: THREE.BufferGeometry;
  private readonly sparkMaterial: THREE.MeshBasicMaterial;
  private readonly tracerGeometry: THREE.BufferGeometry;
  private readonly tracerMaterial: THREE.MeshBasicMaterial;

  private readonly impactPool: PooledImpact[] = [];
  private readonly sparkPool: PooledSpark[] = [];
  private readonly muzzleFlashPool: PooledSpark[] = [];
  private readonly tracerPool: PooledTracer[] = [];
  private readonly normalTarget = new THREE.Vector3();

  private nextImpactIndex = 0;
  private nextSparkIndex = 0;
  private nextMuzzleFlashIndex = 0;
  private nextTracerIndex = 0;
  private isDisposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.decalCoreGeometry = new THREE.CircleGeometry(0.042, 12);
    this.decalCoreMaterial = new THREE.MeshBasicMaterial({
      color: 0x020617,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.decalRingGeometry = new THREE.RingGeometry(0.042, 0.072, 12);
    this.decalRingMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.sparkGeometry = new THREE.OctahedronGeometry(0.07, 0);
    this.sparkMaterial = new THREE.MeshBasicMaterial({ color: 0xfb923c });

    this.tracerGeometry = new THREE.BoxGeometry(0.024, 0.024, 0.8);
    this.tracerMaterial = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    for (let i = 0; i < IMPACT_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.name = `ImpactDecal_${i}`;
      group.visible = false;

      const core = new THREE.Mesh(
        this.decalCoreGeometry,
        this.decalCoreMaterial
      );
      const ring = new THREE.Mesh(
        this.decalRingGeometry,
        this.decalRingMaterial
      );
      ring.position.z = 0.002;
      group.add(core, ring);

      this.scene.add(group);
      this.impactPool.push({ group, remainingSeconds: 0 });
    }

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.sparkGeometry, this.sparkMaterial);
      mesh.visible = false;
      mesh.name = `ImpactSpark_${i}`;
      this.scene.add(mesh);
      this.sparkPool.push({ mesh, remainingSeconds: 0 });
    }

    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.tracerGeometry, this.tracerMaterial);
      mesh.visible = false;
      mesh.name = `BulletTracer_${i}`;
      this.scene.add(mesh);
      this.tracerPool.push({
        mesh,
        start: new THREE.Vector3(),
        end: new THREE.Vector3(),
        direction: new THREE.Vector3(),
        totalDistance: 0,
        traveledDistance: 0,
      });
    }

    for (let i = 0; i < MUZZLE_FLASH_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.sparkGeometry, this.tracerMaterial);
      mesh.visible = false;
      mesh.name = `RemoteMuzzleFlash_${i}`;
      this.scene.add(mesh);
      this.muzzleFlashPool.push({ mesh, remainingSeconds: 0 });
    }
  }

  spawnMuzzleFlash(position: THREE.Vector3): void {
    if (this.isDisposed) {
      return;
    }

    const entry = this.muzzleFlashPool[this.nextMuzzleFlashIndex];
    this.nextMuzzleFlashIndex =
      (this.nextMuzzleFlashIndex + 1) % MUZZLE_FLASH_POOL_SIZE;

    entry.mesh.position.copy(position);
    entry.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      0
    );
    entry.mesh.scale.setScalar(1.35);
    entry.mesh.visible = true;
    entry.remainingSeconds = MUZZLE_FLASH_LIFETIME_SECONDS;
  }

  clearTemporaryEffects(): void {
    for (const tracer of this.tracerPool) {
      tracer.mesh.visible = false;
      tracer.traveledDistance = 0;
      tracer.totalDistance = 0;
    }
    for (const spark of this.sparkPool) {
      spark.mesh.visible = false;
      spark.remainingSeconds = 0;
    }
    for (const flash of this.muzzleFlashPool) {
      flash.mesh.visible = false;
      flash.remainingSeconds = 0;
    }
  }

  spawnTracer(
    origin: THREE.Vector3,
    target: { x: number; y: number; z: number }
  ): void {
    if (this.isDisposed) {
      return;
    }

    const entry = this.tracerPool[this.nextTracerIndex];
    this.nextTracerIndex = (this.nextTracerIndex + 1) % TRACER_POOL_SIZE;

    entry.start.copy(origin);
    entry.end.set(target.x, target.y, target.z);
    entry.direction.subVectors(entry.end, entry.start);

    const dist = entry.direction.length();
    if (dist < 0.05) {
      return;
    }

    entry.direction.divideScalar(dist);
    entry.totalDistance = dist;
    entry.traveledDistance = 0;

    entry.mesh.position.copy(entry.start);
    entry.mesh.lookAt(entry.end);
    entry.mesh.visible = true;
  }

  spawnImpact(hit: RaycastHit): void {
    if (this.isDisposed) {
      return;
    }

    const entry = this.impactPool[this.nextImpactIndex];
    this.nextImpactIndex = (this.nextImpactIndex + 1) % IMPACT_POOL_SIZE;

    entry.group.position.set(
      hit.point.x + hit.normal.x * 0.01,
      hit.point.y + hit.normal.y * 0.01,
      hit.point.z + hit.normal.z * 0.01
    );
    this.normalTarget.set(
      entry.group.position.x + hit.normal.x,
      entry.group.position.y + hit.normal.y,
      entry.group.position.z + hit.normal.z
    );
    entry.group.lookAt(this.normalTarget);
    entry.group.scale.setScalar(1);
    entry.group.visible = true;
    entry.remainingSeconds = IMPACT_LIFETIME_SECONDS;

    const spark = this.sparkPool[this.nextSparkIndex];
    this.nextSparkIndex = (this.nextSparkIndex + 1) % SPARK_POOL_SIZE;
    spark.mesh.position.set(
      hit.point.x + hit.normal.x * 0.03,
      hit.point.y + hit.normal.y * 0.03,
      hit.point.z + hit.normal.z * 0.03
    );
    spark.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      0
    );
    spark.mesh.scale.setScalar(1);
    spark.mesh.visible = true;
    spark.remainingSeconds = SPARK_LIFETIME_SECONDS;
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }

    for (const tracer of this.tracerPool) {
      if (!tracer.mesh.visible) {
        continue;
      }
      tracer.traveledDistance += TRACER_SPEED * deltaSeconds;
      if (tracer.traveledDistance >= tracer.totalDistance) {
        tracer.mesh.visible = false;
      } else {
        tracer.mesh.position
          .copy(tracer.start)
          .addScaledVector(tracer.direction, tracer.traveledDistance);
      }
    }

    for (const spark of this.sparkPool) {
      if (!spark.mesh.visible) {
        continue;
      }
      spark.remainingSeconds -= deltaSeconds;
      if (spark.remainingSeconds <= 0) {
        spark.mesh.visible = false;
        spark.remainingSeconds = 0;
      } else {
        spark.mesh.scale.setScalar(
          Math.max(0.15, spark.remainingSeconds / SPARK_LIFETIME_SECONDS)
        );
      }
    }

    for (const flash of this.muzzleFlashPool) {
      if (!flash.mesh.visible) {
        continue;
      }
      flash.remainingSeconds -= deltaSeconds;
      if (flash.remainingSeconds <= 0) {
        flash.mesh.visible = false;
        flash.remainingSeconds = 0;
      } else {
        flash.mesh.scale.setScalar(
          Math.max(0.2, (flash.remainingSeconds / MUZZLE_FLASH_LIFETIME_SECONDS) * 1.35)
        );
      }
    }

    for (const entry of this.impactPool) {
      if (!entry.group.visible) {
        continue;
      }
      entry.remainingSeconds -= deltaSeconds;
      if (entry.remainingSeconds <= 0) {
        entry.group.visible = false;
        entry.remainingSeconds = 0;
      } else if (entry.remainingSeconds < IMPACT_FADE_SECONDS) {
        entry.group.scale.setScalar(
          Math.max(0.1, entry.remainingSeconds / IMPACT_FADE_SECONDS)
        );
      }
    }
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    for (const entry of this.impactPool) {
      this.scene.remove(entry.group);
    }
    for (const spark of this.sparkPool) {
      this.scene.remove(spark.mesh);
    }
    for (const tracer of this.tracerPool) {
      this.scene.remove(tracer.mesh);
    }
    for (const flash of this.muzzleFlashPool) {
      this.scene.remove(flash.mesh);
    }
    this.impactPool.length = 0;
    this.sparkPool.length = 0;
    this.muzzleFlashPool.length = 0;
    this.tracerPool.length = 0;
    this.decalCoreGeometry.dispose();
    this.decalCoreMaterial.dispose();
    this.decalRingGeometry.dispose();
    this.decalRingMaterial.dispose();
    this.sparkGeometry.dispose();
    this.sparkMaterial.dispose();
    this.tracerGeometry.dispose();
    this.tracerMaterial.dispose();
  }
}
