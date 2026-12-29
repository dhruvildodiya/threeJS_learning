import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";
import type { RaycastHit } from "../physics/PhysicsWorld";
import {
  BODY_HIT_STYLE,
  HEADSHOT_STYLE,
  IMPACT_STYLES,
  ImpactParticles,
  createSoftTexture,
  type ImpactStyle,
} from "./ImpactParticles";
import { ShellCasings } from "./ShellCasings";

interface PooledImpact {
  group: THREE.Group;
  glow: THREE.Mesh;
  glowMaterial: THREE.MeshBasicMaterial;
  size: number;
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
const IMPACT_LIFETIME_SECONDS = 9;
const GLOW_SECONDS = 0.55;
const IMPACT_FADE_SECONDS = 0.6;
const FLASH_LIGHT_SECONDS = 0.09;
const MUZZLE_FLASH_POOL_SIZE = 12;
const MUZZLE_FLASH_LIFETIME_SECONDS = 0.065;
const TRACER_POOL_SIZE = 32;
const TRACER_SPEED = 140;

export class WeaponEffectsManager {
  private readonly scene: THREE.Scene;
  private readonly particles: ImpactParticles;
  private readonly casings: ShellCasings;
  private readonly impactLight = new THREE.PointLight(0xffffff, 0, 5, 2);
  private impactLightRemaining = 0;
  private readonly decalGeometry = new THREE.PlaneGeometry(1, 1);
  private readonly decalTexture: THREE.CanvasTexture;
  private readonly glowTexture: THREE.CanvasTexture;
  private readonly decalMaterial: THREE.MeshBasicMaterial;
  private readonly sparkGeometry: THREE.BufferGeometry;
  private readonly tracerGeometry: THREE.BufferGeometry;
  private readonly tracerMaterial: THREE.MeshBasicMaterial;

  private readonly impactPool: PooledImpact[] = [];
  private readonly muzzleFlashPool: PooledSpark[] = [];
  private readonly tracerPool: PooledTracer[] = [];
  private readonly normalTarget = new THREE.Vector3();

  private nextImpactIndex = 0;
  private nextMuzzleFlashIndex = 0;
  private nextTracerIndex = 0;
  private isDisposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.particles = new ImpactParticles(scene);
    this.casings = new ShellCasings(scene);
    // Always in the scene: adding or removing lights recompiles every shader.
    scene.add(this.impactLight);

    this.decalTexture = createSoftTexture([
      [0, "rgba(2,4,10,1)"],
      [0.26, "rgba(4,7,14,0.98)"],
      [0.34, "rgba(12,16,24,0.6)"],
      [1, "rgba(12,16,24,0)"],
    ]);
    this.glowTexture = createSoftTexture([
      [0, "rgba(255,255,255,1)"],
      [0.3, "rgba(255,255,255,0.7)"],
      [1, "rgba(255,255,255,0)"],
    ]);
    this.decalMaterial = new THREE.MeshBasicMaterial({
      map: this.decalTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.sparkGeometry = new THREE.OctahedronGeometry(0.07, 0);

    this.tracerGeometry = new THREE.BoxGeometry(0.024, 0.024, 0.8);
    this.tracerMaterial = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    for (let i = 0; i < IMPACT_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.name = `ImpactDecal_${i}`;
      group.visible = false;

      const glowMaterial = new THREE.MeshBasicMaterial({
        map: this.glowTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const glow = new THREE.Mesh(this.decalGeometry, glowMaterial);
      glow.position.z = 0.003;
      group.add(new THREE.Mesh(this.decalGeometry, this.decalMaterial), glow);

      this.scene.add(group);
      this.impactPool.push({
        group,
        glow,
        glowMaterial,
        size: 1,
        remainingSeconds: 0,
      });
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
    this.particles.clear();
    this.casings.clear();
    this.impactLight.intensity = 0;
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

  ejectCasing(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    floorY: number,
    casing: { readonly color: number; readonly size: number }
  ): void {
    if (!this.isDisposed) {
      this.casings.eject(position, velocity, floorY, casing.color, casing.size);
    }
  }

  spawnBodyHit(
    point: { x: number; y: number; z: number },
    shooter: { x: number; y: number; z: number },
    isHeadshot: boolean
  ): void {
    if (this.isDisposed) {
      return;
    }
    this.normalTarget
      .set(shooter.x - point.x, shooter.y - point.y, shooter.z - point.z)
      .normalize();
    const style = isHeadshot ? HEADSHOT_STYLE : BODY_HIT_STYLE;
    this.particles.burst(point, this.normalTarget, style, false);
    this.flashLight(point, this.normalTarget, style);
  }

  private flashLight(
    point: { x: number; y: number; z: number },
    normal: { x: number; y: number; z: number },
    style: ImpactStyle
  ): void {
    this.impactLight.position.set(
      point.x + normal.x * 0.25,
      point.y + normal.y * 0.25,
      point.z + normal.z * 0.25
    );
    this.impactLight.color.setHex(style.color);
    this.impactLight.intensity = 4 * style.size;
    this.impactLightRemaining = FLASH_LIGHT_SECONDS;
  }

  spawnImpact(hit: RaycastHit, weaponId: WeaponId): void {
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
    entry.group.rotateZ(Math.random() * Math.PI * 2);
    const style = IMPACT_STYLES[weaponId];
    entry.size = 0.17 * style.size;
    entry.group.scale.setScalar(entry.size);
    entry.glowMaterial.color.setHex(style.color);
    entry.glow.visible = true;
    entry.group.visible = true;
    entry.remainingSeconds = IMPACT_LIFETIME_SECONDS;
    this.particles.burst(hit.point, hit.normal, style);
    this.flashLight(hit.point, hit.normal, style);
  }

  update(
    deltaSeconds: number,
    onCasingLanded: (position: THREE.Vector3, size: number) => void = () => {}
  ): void {
    if (this.isDisposed) {
      return;
    }

    this.particles.update(deltaSeconds);
    this.casings.update(deltaSeconds, onCasingLanded);
    if (this.impactLightRemaining > 0) {
      this.impactLightRemaining -= deltaSeconds;
      if (this.impactLightRemaining <= 0) {
        this.impactLight.intensity = 0;
      }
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
        continue;
      }
      if (entry.glow.visible) {
        const heat =
          1 - (IMPACT_LIFETIME_SECONDS - entry.remainingSeconds) / GLOW_SECONDS;
        entry.glow.visible = heat > 0;
        entry.glowMaterial.opacity = Math.max(0, heat);
      }
      if (entry.remainingSeconds < IMPACT_FADE_SECONDS) {
        entry.group.scale.setScalar(
          entry.size *
            Math.max(0.05, entry.remainingSeconds / IMPACT_FADE_SECONDS)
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
      entry.glowMaterial.dispose();
    }
    this.particles.dispose();
    this.casings.dispose();
    this.scene.remove(this.impactLight);
    this.impactLight.dispose();
    for (const tracer of this.tracerPool) {
      this.scene.remove(tracer.mesh);
    }
    for (const flash of this.muzzleFlashPool) {
      this.scene.remove(flash.mesh);
    }
    this.impactPool.length = 0;
    this.muzzleFlashPool.length = 0;
    this.tracerPool.length = 0;
    this.decalGeometry.dispose();
    this.decalMaterial.dispose();
    this.decalTexture.dispose();
    this.glowTexture.dispose();
    this.sparkGeometry.dispose();
    this.tracerGeometry.dispose();
    this.tracerMaterial.dispose();
  }
}
