import RAPIER from "@dimforge/rapier3d-compat";
import { MOVEMENT_CONFIG } from "@combat-zone/game-config";

export const SERVER_FIXED_TIMESTEP = 1 / 60;
export const SERVER_GRAVITY_Y = MOVEMENT_CONFIG.gravityY;

let rapierInitPromise: Promise<typeof RAPIER> | null = null;

export async function ensureServerRapierInitialized(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierInitPromise;
}

export class ServerPhysicsWorld {
  readonly rapier: typeof RAPIER;
  readonly world: RAPIER.World;
  private arenaCollider: RAPIER.Collider | null = null;
  private isDisposed = false;

  private constructor(rapier: typeof RAPIER) {
    this.rapier = rapier;
    this.world = new rapier.World({ x: 0, y: SERVER_GRAVITY_Y, z: 0 });
  }

  static async create(): Promise<ServerPhysicsWorld> {
    const rapier = await ensureServerRapierInitialized();
    return new ServerPhysicsWorld(rapier);
  }

  setArenaTrimesh(vertices: Float32Array, indices: Uint32Array): void {
    if (this.isDisposed) {
      return;
    }
    if (this.arenaCollider) {
      this.world.removeCollider(this.arenaCollider, false);
      this.arenaCollider = null;
    }
    const desc = this.rapier.ColliderDesc.trimesh(vertices, indices);
    this.arenaCollider = this.world.createCollider(desc);
  }

  step(): void {
    if (!this.isDisposed) {
      this.world.step();
    }
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.arenaCollider = null;
    this.world.free();
  }
}
