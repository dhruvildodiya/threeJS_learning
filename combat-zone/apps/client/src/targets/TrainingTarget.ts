import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { HealthComponent, type DamageResult } from "../combat/HealthComponent";
import { disposeObject3D } from "../engine/disposal";
import type { PhysicsWorld } from "../physics/PhysicsWorld";

export interface TrainingTargetConfig {
  readonly id: string;
  readonly label: string;
  readonly position: readonly [number, number, number];
  readonly rotationY?: number;
  readonly maxHealth?: number;
  readonly respawnDelaySeconds?: number;
}

export interface TargetHitOutcome {
  readonly targetId: string;
  readonly label: string;
  readonly result: DamageResult;
  readonly worldCenter: THREE.Vector3;
}

const TARGET_HALF_EXTENTS = { x: 0.45, y: 0.85, z: 0.22 } as const;
const DEFAULT_MAX_HEALTH = 100;
const DEFAULT_RESPAWN_DELAY = 4.0;
const HIT_FLASH_DURATION = 0.12;

export class TrainingTarget {
  readonly id: string;
  readonly label: string;
  readonly health: HealthComponent;
  readonly colliderHandle: number;
  readonly respawnDelaySeconds: number;

  private readonly scene: THREE.Scene;
  private readonly physicsWorld: PhysicsWorld;
  private readonly rigidBody: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly group: THREE.Group;
  private readonly plateMaterial: THREE.MeshStandardMaterial;
  private readonly coreMaterial: THREE.MeshStandardMaterial;
  private readonly centerPosition = new THREE.Vector3();

  private hitFlashRemaining = 0;
  private respawnRemaining = 0;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    physicsWorld: PhysicsWorld,
    config: TrainingTargetConfig
  ) {
    this.id = config.id;
    this.label = config.label;
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.health = new HealthComponent(config.maxHealth ?? DEFAULT_MAX_HEALTH);
    this.respawnDelaySeconds =
      config.respawnDelaySeconds ?? DEFAULT_RESPAWN_DELAY;

    const [x, y, z] = config.position;
    const rotY = config.rotationY ?? 0;
    const centerY = y + TARGET_HALF_EXTENTS.y;
    this.centerPosition.set(x, centerY, z);

    const quat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotY
    );

    const { rapier, world } = physicsWorld;
    const bodyDesc = rapier.RigidBodyDesc.fixed()
      .setTranslation(x, centerY, z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    this.rigidBody = world.createRigidBody(bodyDesc);

    const colliderDesc = rapier.ColliderDesc.cuboid(
      TARGET_HALF_EXTENTS.x,
      TARGET_HALF_EXTENTS.y,
      TARGET_HALF_EXTENTS.z
    );
    this.collider = world.createCollider(colliderDesc, this.rigidBody);
    this.colliderHandle = this.collider.handle;

    this.group = new THREE.Group();
    this.group.name = `TrainingTarget_${config.id}`;
    this.group.position.set(x, centerY, z);
    this.group.quaternion.copy(quat);

    const standMaterial = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.5,
      metalness: 0.6,
    });
    this.plateMaterial = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.5,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    this.coreMaterial = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.4,
      roughness: 0.3,
      metalness: 0.2,
    });

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.16, 0.5),
      standMaterial
    );
    base.position.y = -TARGET_HALF_EXTENTS.y + 0.08;

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 1.45, 0.18),
      this.plateMaterial
    );
    plate.position.y = 0.06;

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 0.22, 16),
      this.coreMaterial
    );
    core.rotation.x = Math.PI / 2;
    core.position.y = 0.2;

    this.group.add(base, plate, core);
    this.scene.add(this.group);
  }

  applyDamage(amount: number): TargetHitOutcome | null {
    if (this.isDisposed || this.health.isDead()) {
      return null;
    }

    const result = this.health.applyDamage(amount);
    if (result.applied <= 0) {
      return null;
    }

    this.hitFlashRemaining = HIT_FLASH_DURATION;
    this.plateMaterial.emissive.setHex(0xf97316);
    this.plateMaterial.emissiveIntensity = 1.6;
    this.coreMaterial.emissive.setHex(0xfef08a);

    if (result.destroyed) {
      this.group.visible = false;
      this.collider.setEnabled(false);
      this.respawnRemaining = this.respawnDelaySeconds;
    }

    return {
      targetId: this.id,
      label: this.label,
      result,
      worldCenter: this.centerPosition.clone(),
    };
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }

    if (this.hitFlashRemaining > 0) {
      this.hitFlashRemaining -= deltaSeconds;
      if (this.hitFlashRemaining <= 0) {
        this.hitFlashRemaining = 0;
        this.plateMaterial.emissive.setHex(0x000000);
        this.plateMaterial.emissiveIntensity = 0;
        this.coreMaterial.emissive.setHex(0x0ea5e9);
      }
    }

    if (this.health.isDead()) {
      this.respawnRemaining -= deltaSeconds;
      if (this.respawnRemaining <= 0) {
        this.respawn();
      }
    }
  }

  respawn(): void {
    if (this.isDisposed) {
      return;
    }
    this.health.reset();
    this.hitFlashRemaining = 0;
    this.respawnRemaining = 0;
    this.plateMaterial.emissive.setHex(0x000000);
    this.plateMaterial.emissiveIntensity = 0;
    this.coreMaterial.emissive.setHex(0x0ea5e9);
    this.group.visible = true;
    this.collider.setEnabled(true);
  }

  /** Dummies exist only in practice; the server knows nothing about them. */
  setActive(active: boolean): void {
    if (active) {
      this.respawn();
      return;
    }
    this.group.visible = false;
    this.collider.setEnabled(false);
  }

  getCenterPosition(): THREE.Vector3 {
    return this.centerPosition;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.scene.remove(this.group);
    disposeObject3D(this.group);
    this.physicsWorld.world.removeRigidBody(this.rigidBody);
  }
}
