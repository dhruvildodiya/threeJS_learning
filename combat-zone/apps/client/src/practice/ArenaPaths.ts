import type { PhysicsWorld } from "../physics/PhysicsWorld";

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const CELL_METRES = 0.8;
/** Cells per row; covers more than the arena either way. */
const ROW = 256;
/** Ramps climb at most this much from one cell to the next. */
const MAX_RISE = 0.7;
const KNEE_HEIGHT = 0.9;
/** Slightly wider than half a cell, so nobody slips through a wall. */
const BODY_RADIUS = 0.42;
const BODY_HALF_HEIGHT = 0.33;
const SHOULDER_METRES = 0.35;
/** Lifted off the floor: slopes and low steps are fine to walk on. */
const BODY_CENTER = 1.05;
const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

function columnOf(value: number): number {
  return Math.round(value / CELL_METRES) + ROW / 2;
}

/** Everywhere a player can walk to, and the way from one place to another. */
export class ArenaPaths {
  private readonly points: Point[] = [];
  private readonly links: number[][] = [];
  /** A place under a deck and the deck above it share a cell. */
  private readonly cells = new Map<number, number[]>();

  /** Spreads out from the starts, so sealed-off places are never found. */
  constructor(physicsWorld: PhysicsWorld, starts: readonly Point[]) {
    const { rapier, world } = physicsWorld;
    const body = new rapier.Capsule(BODY_HALF_HEIGHT, BODY_RADIUS);
    const upright = { x: 0, y: 0, z: 0, w: 1 };
    const arenaOnly = rapier.QueryFilterFlags.EXCLUDE_KINEMATIC;

    const addAt = (column: number, row: number, fromY: number): number => {
      const x = (column - ROW / 2) * CELL_METRES;
      const z = (row - ROW / 2) * CELL_METRES;
      const down = new rapier.Ray(
        { x, y: fromY + KNEE_HEIGHT, z },
        { x: 0, y: -1, z: 0 }
      );
      const hit = world.castRay(
        down,
        KNEE_HEIGHT + MAX_RISE,
        true,
        arenaOnly
      );
      if (!hit) {
        return -1;
      }
      const y = fromY + KNEE_HEIGHT - hit.timeOfImpact;
      if (y - fromY > MAX_RISE) {
        return -1;
      }
      const known = this.at(column, row, y);
      if (known !== -1) {
        return known;
      }
      const center = { x, y: y + BODY_CENTER, z };
      if (world.intersectionWithShape(center, upright, body, arenaOnly)) {
        return -1;
      }
      const id = this.points.push({ x, y, z }) - 1;
      this.links.push([]);
      const key = row * ROW + column;
      this.cells.set(key, [...(this.cells.get(key) ?? []), id]);
      return id;
    };

    for (const start of starts) {
      addAt(columnOf(start.x), columnOf(start.z), start.y);
    }
    // The list grows while it is walked through.
    for (let id = 0; id < this.points.length; id++) {
      const { x, y, z } = this.points[id];
      const straight = new Map<string, number>();
      for (const [dx, dz] of NEIGHBOURS) {
        // Cutting a corner needs both of its sides to be free.
        if (
          dx !== 0 &&
          dz !== 0 &&
          (straight.get(`${dx},0`) === -1 || straight.get(`0,${dz}`) === -1)
        ) {
          continue;
        }
        const next = addAt(columnOf(x) + dx, columnOf(z) + dz, y);
        straight.set(`${dx},${dz}`, next);
        if (next !== -1) {
          this.links[id].push(next);
        }
      }
    }
  }

  getPoints(): readonly Point[] {
    return this.points;
  }

  /** The corners of the way there; empty when there is none. */
  findPath(from: Point, to: Point): Point[] {
    const start = this.nearest(from);
    const goal = this.nearest(to);
    if (start === -1 || goal === -1) {
      return [];
    }
    // Backwards from the goal, so the trail reads forwards.
    const next = new Int32Array(this.points.length).fill(-1);
    next[goal] = goal;
    const queue = [goal];
    for (let i = 0; i < queue.length && next[start] === -1; i++) {
      for (const link of this.links[queue[i]]) {
        if (next[link] === -1) {
          next[link] = queue[i];
          queue.push(link);
        }
      }
    }
    if (next[start] === -1) {
      return [];
    }
    const corners: Point[] = [];
    let anchor = this.points[start];
    for (let id = start; id !== goal; id = next[id]) {
      const after = this.points[next[id]];
      if (!this.canWalkStraight(anchor, after)) {
        anchor = this.points[id];
        corners.push(anchor);
      }
    }
    corners.push(this.points[goal]);
    if (!this.canWalkStraight(from, corners[0])) {
      corners.unshift(this.points[start]);
    }
    return corners;
  }

  /** Leaves room for the shoulders, which would catch on corners. */
  canWalkStraight(from: Point, to: Point): boolean {
    const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    const sideX = (-(to.z - from.z) / length) * SHOULDER_METRES;
    const sideZ = ((to.x - from.x) / length) * SHOULDER_METRES;
    return [0, 1, -1].every((side) =>
      this.isLineFree(
        { x: from.x + sideX * side, y: from.y, z: from.z + sideZ * side },
        { x: to.x + sideX * side, y: to.y, z: to.z + sideZ * side }
      )
    );
  }

  private isLineFree(from: Point, to: Point): boolean {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.ceil(length / (CELL_METRES / 2));
    let { y } = from;
    for (let i = 1; i <= steps; i++) {
      const share = i / steps;
      const id = this.at(
        columnOf(from.x + (to.x - from.x) * share),
        columnOf(from.z + (to.z - from.z) * share),
        y
      );
      if (id === -1) {
        return false;
      }
      ({ y } = this.points[id]);
    }
    return Math.abs(y - to.y) <= MAX_RISE;
  }

  private at(column: number, row: number, y: number): number {
    for (const id of this.cells.get(row * ROW + column) ?? []) {
      if (Math.abs(this.points[id].y - y) <= MAX_RISE) {
        return id;
      }
    }
    return -1;
  }

  /** Also for someone in the air or tight against a wall. */
  private nearest({ x, y, z }: Point): number {
    let best = -1;
    let bestDistance = Infinity;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const key = (columnOf(z) + dz) * ROW + columnOf(x) + dx;
        for (const id of this.cells.get(key) ?? []) {
          const point = this.points[id];
          const distance =
            Math.hypot(point.x - x, point.z - z) + Math.abs(point.y - y) * 2;
          if (distance < bestDistance) {
            best = id;
            bestDistance = distance;
          }
        }
      }
    }
    return best;
  }
}
