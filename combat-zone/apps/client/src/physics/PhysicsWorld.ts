import RAPIER from "@dimforge/rapier3d-compat";

export const PHYSICS_FIXED_TIMESTEP = 1 / 60;
export const PHYSICS_GRAVITY_Y = -16.0;
const MAX_FRAME_DELTA = 0.1;

export interface RaycastHit {
  readonly distance: number;
  readonly colliderHandle: number;
  readonly point: { x: number; y: number; z: number };
  readonly normal: { x: number; y: number; z: number };
}

let rapierInitPromise: Promise<typeof RAPIER> | null = null;

export async function ensureRapierInitialized(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierInitPromise;
}

export class PhysicsWorld {
  readonly rapier: typeof RAPIER;
  readonly world: RAPIER.World;
  private accumulator = 0;
  private isDisposed = false;

  private constructor(rapier: typeof RAPIER) {
    this.rapier = rapier;
    this.world = new rapier.World({ x: 0, y: PHYSICS_GRAVITY_Y, z: 0 });
  }

  static async create(): Promise<PhysicsWorld> {
    const rapier = await ensureRapierInitialized();
    return new PhysicsWorld(rapier);
  }

  step(deltaSeconds: number, onFixedStep: (fixedDt: number) => void): void {
    if (this.isDisposed) {
      return;
    }

    const clampedDelta = Math.min(Math.max(deltaSeconds, 0), MAX_FRAME_DELTA);
    this.accumulator += clampedDelta;

    while (this.accumulator >= PHYSICS_FIXED_TIMESTEP) {
      onFixedStep(PHYSICS_FIXED_TIMESTEP);
      this.world.step();
      this.accumulator -= PHYSICS_FIXED_TIMESTEP;
    }
  }

  /** How long ago the latest step should have happened. */
  getLagSeconds(): number {
    return this.accumulator;
  }

  castRay(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    maxDistance: number,
    excludeCollider?: RAPIER.Collider
  ): number | null {
    if (this.isDisposed) {
      return null;
    }
    const ray = new this.rapier.Ray(origin, direction);
    const hit = this.world.castRay(
      ray,
      maxDistance,
      true,
      undefined,
      undefined,
      excludeCollider
    );
    return hit ? hit.timeOfImpact : null;
  }

  castRayWithNormal(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    maxDistance: number,
    excludeCollider?: RAPIER.Collider,
    skipHandle?: number
  ): RaycastHit | null {
    if (this.isDisposed) {
      return null;
    }
    const ray = new this.rapier.Ray(origin, direction);
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      undefined,
      excludeCollider,
      undefined,
      skipHandle === undefined
        ? undefined
        : (collider) => collider.handle !== skipHandle
    );
    if (!hit) {
      return null;
    }

    const toi = hit.timeOfImpact;
    return {
      distance: toi,
      colliderHandle: hit.collider.handle,
      point: {
        x: origin.x + direction.x * toi,
        y: origin.y + direction.y * toi,
        z: origin.z + direction.z * toi,
      },
      normal: hit.normal,
    };
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.world.free();
  }
}
