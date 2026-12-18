import type { WeaponDefinition } from "@combat-zone/game-config";
import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import type { PhysicsWorld, RaycastHit } from "../physics/PhysicsWorld";

export interface PelletShotResult {
  readonly hit: RaycastHit | null;
  readonly endPoint: { x: number; y: number; z: number };
}

export class WeaponShooter {
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly pelletDir = new THREE.Vector3();

  fireHitscan(
    camera: THREE.PerspectiveCamera,
    physicsWorld: PhysicsWorld,
    definition: WeaponDefinition,
    excludeCollider?: RAPIER.Collider,
    isAiming = false,
    extraSpreadRadians = 0
  ): PelletShotResult[] {
    camera.getWorldDirection(this.forward);
    this.right.crossVectors(this.forward, camera.up).normalize();
    this.up.crossVectors(this.right, this.forward).normalize();

    const spread =
      definition.spreadRadians *
        (isAiming ? definition.adsSpreadMultiplier : 1) +
      extraSpreadRadians;
    const results: PelletShotResult[] = [];

    for (let i = 0; i < definition.pellets; i++) {
      this.pelletDir.copy(this.forward);

      if (spread > 0) {
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random()) * spread;
        this.pelletDir
          .addScaledVector(this.right, Math.cos(angle) * radius)
          .addScaledVector(this.up, Math.sin(angle) * radius)
          .normalize();
      }

      const hit = physicsWorld.castRayWithNormal(
        camera.position,
        this.pelletDir,
        definition.maxRange,
        excludeCollider
      );

      if (hit) {
        results.push({ hit, endPoint: hit.point });
      } else {
        results.push({
          hit: null,
          endPoint: {
            x: camera.position.x + this.pelletDir.x * definition.maxRange,
            y: camera.position.y + this.pelletDir.y * definition.maxRange,
            z: camera.position.z + this.pelletDir.z * definition.maxRange,
          },
        });
      }
    }

    return results;
  }
}
