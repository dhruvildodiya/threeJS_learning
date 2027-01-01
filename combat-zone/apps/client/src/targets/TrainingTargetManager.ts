import type { ArenaId } from "@combat-zone/game-config";
import * as THREE from "three";
import type { PhysicsWorld } from "../physics/PhysicsWorld";
import type { PelletShotResult } from "../weapons/WeaponShooter";
import {
  TrainingTarget,
  type TargetHitOutcome,
  type TrainingTargetConfig,
} from "./TrainingTarget";

export interface TargetAimInfo {
  readonly id: string;
  readonly label: string;
  readonly currentHealth: number;
  readonly maxHealth: number;
}

export const DEFAULT_NEON_OUTPOST_TARGETS: readonly TrainingTargetConfig[] = [
  {
    id: "target_center_north",
    label: "Dummy Alpha",
    position: [0, 0.12, -11],
    rotationY: 0,
    maxHealth: 100,
    respawnDelaySeconds: 4,
  },
  {
    id: "target_center_south",
    label: "Dummy Bravo",
    position: [0, 0.12, 11],
    rotationY: Math.PI,
    maxHealth: 100,
    respawnDelaySeconds: 4,
  },
  {
    id: "target_east_lane",
    label: "Dummy Charlie",
    position: [16, 0.12, 0],
    rotationY: -Math.PI / 2,
    maxHealth: 100,
    respawnDelaySeconds: 4,
  },
  {
    id: "target_west_lane",
    label: "Dummy Delta",
    position: [-16, 0.12, 0],
    rotationY: Math.PI / 2,
    maxHealth: 100,
    respawnDelaySeconds: 4,
  },
  {
    id: "target_ne_deck",
    label: "Dummy Echo",
    position: [18, 0.12, -18],
    rotationY: -Math.PI * 0.75,
    maxHealth: 100,
    respawnDelaySeconds: 4,
  },
] as const;

const DEPOT_TARGETS: readonly TrainingTargetConfig[] = [
  {
    id: "target_hall_north",
    label: "Dummy Alpha",
    position: [0, 0.12, -8],
  },
  {
    id: "target_hall_south",
    label: "Dummy Bravo",
    position: [0, 0.12, 8],
    rotationY: Math.PI,
  },
  {
    id: "target_long_lane",
    label: "Dummy Charlie",
    position: [14, 0.12, 9],
    rotationY: Math.PI,
  },
  {
    id: "target_yard",
    label: "Dummy Delta",
    position: [-14, 0.12, -8],
  },
  {
    id: "target_deck",
    label: "Dummy Echo",
    position: [-18.5, 1.62, 0],
    rotationY: Math.PI / 2,
  },
];

export const ARENA_TARGETS: Readonly<
  Record<ArenaId, readonly TrainingTargetConfig[]>
> = {
  neon_outpost: DEFAULT_NEON_OUTPOST_TARGETS,
  freight_depot: DEPOT_TARGETS,
};

export class TrainingTargetManager {
  private readonly scene: THREE.Scene;
  private readonly physicsWorld: PhysicsWorld;
  private readonly targetsByCollider = new Map<number, TrainingTarget>();
  private readonly targets: TrainingTarget[] = [];
  private isActive = true;
  private isDisposed = false;

  constructor(
    scene: THREE.Scene,
    physicsWorld: PhysicsWorld,
    configs: readonly TrainingTargetConfig[] = DEFAULT_NEON_OUTPOST_TARGETS
  ) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;

    for (const config of configs) {
      this.spawnTarget(config);
    }
  }

  spawnTarget(config: TrainingTargetConfig): TrainingTarget {
    const target = new TrainingTarget(this.scene, this.physicsWorld, config);
    this.targets.push(target);
    this.targetsByCollider.set(target.colliderHandle, target);
    return target;
  }

  processShotHits(
    shots: readonly PelletShotResult[],
    damagePerPellet: number
  ): TargetHitOutcome[] {
    if (this.isDisposed) {
      return [];
    }

    const aggregatedDamage = new Map<TrainingTarget, number>();
    for (const shot of shots) {
      if (!shot.hit) {
        continue;
      }
      const target = this.targetsByCollider.get(shot.hit.colliderHandle);
      if (!target || target.health.isDead()) {
        continue;
      }
      aggregatedDamage.set(
        target,
        (aggregatedDamage.get(target) ?? 0) + damagePerPellet
      );
    }

    const outcomes: TargetHitOutcome[] = [];
    for (const [target, totalDamage] of aggregatedDamage) {
      const outcome = target.applyDamage(totalDamage);
      if (outcome) {
        outcomes.push(outcome);
      }
    }

    return outcomes;
  }

  getAimedTargetInfo(colliderHandle: number | null): TargetAimInfo | null {
    if (this.isDisposed || colliderHandle === null) {
      return null;
    }
    const target = this.targetsByCollider.get(colliderHandle);
    if (!target || target.health.isDead()) {
      return null;
    }
    return {
      id: target.id,
      label: target.label,
      currentHealth: target.health.getCurrentHealth(),
      maxHealth: target.health.maxHealth,
    };
  }

  setActive(active: boolean): void {
    if (this.isDisposed || this.isActive === active) {
      return;
    }
    this.isActive = active;
    for (const target of this.targets) {
      target.setActive(active);
    }
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed || !this.isActive) {
      return;
    }
    for (const target of this.targets) {
      target.update(deltaSeconds);
    }
  }

  getTargets(): readonly TrainingTarget[] {
    return this.targets;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    for (const target of this.targets) {
      target.dispose();
    }
    this.targets.length = 0;
    this.targetsByCollider.clear();
  }
}
