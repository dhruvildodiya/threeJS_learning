import RAPIER from "@dimforge/rapier3d-compat";
import {
  ARENAS,
  DEFAULT_ARENA_ID,
  MOVEMENT_CONFIG,
  type ArenaId,
} from "@combat-zone/game-config";
import { loadCollisionGeometryFromGlb, resolveArenaGlbPath } from "./GlbCollisionLoader.js";

export const SERVER_FIXED_TIMESTEP = 1 / 60;
export const SERVER_GRAVITY_Y = MOVEMENT_CONFIG.gravityY;

let rapierInitPromise: Promise<typeof RAPIER> | null = null;

export async function ensureServerRapierInitialized(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierInitPromise;
}

const arenaSnapshots = new Map<ArenaId, Promise<Uint8Array>>();

async function buildArenaSnapshot(arenaId: ArenaId): Promise<Uint8Array> {
  const [arena, { vertices, indices }] = await Promise.all([
    ServerPhysicsWorld.create(),
    loadCollisionGeometryFromGlb(resolveArenaGlbPath(ARENAS[arenaId].modelFile)),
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
  static async createArena(
    arenaId: ArenaId = DEFAULT_ARENA_ID
  ): Promise<ServerPhysicsWorld> {
    let arenaSnapshot = arenaSnapshots.get(arenaId);
    if (!arenaSnapshot) {
      arenaSnapshot = buildArenaSnapshot(arenaId).catch((error: unknown) => {
        arenaSnapshots.delete(arenaId);
        throw error;
      });
      arenaSnapshots.set(arenaId, arenaSnapshot);
    }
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
