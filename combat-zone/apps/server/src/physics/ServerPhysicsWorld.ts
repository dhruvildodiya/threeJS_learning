import RAPIER from "@dimforge/rapier3d-compat";
import { MOVEMENT_CONFIG } from "@combat-zone/game-config";
import { loadCollisionGeometryFromGlb } from "./GlbCollisionLoader.js";

export const SERVER_FIXED_TIMESTEP = 1 / 60;
export const SERVER_GRAVITY_Y = MOVEMENT_CONFIG.gravityY;

let rapierInitPromise: Promise<typeof RAPIER> | null = null;

export async function ensureServerRapierInitialized(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierInitPromise;
}

let arenaSnapshot: Promise<Uint8Array> | null = null;

async function buildArenaSnapshot(): Promise<Uint8Array> {
  const [arena, { vertices, indices }] = await Promise.all([
    ServerPhysicsWorld.create(),
    loadCollisionGeometryFromGlb(),
  ]);
  arena.setArenaTrimesh(vertices, indices);
  // Ray and shape casts only find colliders that a step has seen.
  arena.world.step();
  const snapshot = arena.world.takeSnapshot();
  arena.dispose();
  return snapshot;
}

export class ServerPhysicsWorld {
  readonly rapier: typeof RAPIER;
  readonly world: RAPIER.World;
  private arenaCollider: RAPIER.Collider | null = null;
  private isDisposed = false;

  private constructor(rapier: typeof RAPIER, world: RAPIER.World) {
    this.rapier = rapier;
    this.world = world;
  }

  static async create(): Promise<ServerPhysicsWorld> {
    const rapier = await ensureServerRapierInitialized();
    return new ServerPhysicsWorld(
      rapier,
      new rapier.World({ x: 0, y: SERVER_GRAVITY_Y, z: 0 })
    );
  }

  /**
   * An arena that is ready to play in and never needs a step: nothing in it is
   * dynamic, and players are moved and hit one by one. Stepping again would make
   * Node optimise Rapier's solver, which briefly takes over 200 MB of memory, so
   * the arena is built once and every room gets a copy.
   */
  static async createArena(): Promise<ServerPhysicsWorld> {
    arenaSnapshot ??= buildArenaSnapshot().catch((error: unknown) => {
      arenaSnapshot = null;
      throw error;
    });
    const [rapier, snapshot] = await Promise.all([
      ensureServerRapierInitialized(),
      arenaSnapshot,
    ]);
    return new ServerPhysicsWorld(rapier, rapier.World.restoreSnapshot(snapshot));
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

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.arenaCollider = null;
    this.world.free();
  }
}
