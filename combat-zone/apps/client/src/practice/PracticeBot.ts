import {
  CROUCH_EYE_HEIGHT,
  GAME_CONFIG,
  MOVEMENT_CONFIG,
  ShotAccuracy,
  STAND_EYE_HEIGHT,
  WEAPONS,
  type WeaponDefinition,
  type WeaponId,
} from "@combat-zone/game-config";
import type { PlayerStateSnapshot } from "@combat-zone/shared";
import type RAPIER from "@dimforge/rapier3d-compat";
import { HealthComponent } from "../combat/HealthComponent";
import type { PhysicsWorld, RaycastHit } from "../physics/PhysicsWorld";
import { PlayerController, type LeaningBody } from "../player/PlayerController";
import { shortestAngleDelta } from "../players/RemoteSnapshotBuffer";
import { WeaponInstance } from "../weapons/WeaponManager";
import type { ArenaPaths, Point } from "./ArenaPaths";
import type { BotSkill } from "./botSkill";

/** The player as the bots know them. */
export interface BotTarget {
  readonly feet: Point;
  /** Top of the head. */
  readonly top: number;
  readonly isCrouching: boolean;
  readonly colliderHandle: number;
  /** Set while the player leans, which the collider does not show. */
  readonly leaning?: LeaningBody | null;
}

export interface BotShot {
  readonly origin: Point;
  readonly yaw: number;
  readonly pitch: number;
  readonly spread: number;
  readonly weapon: WeaponDefinition;
}

/** The distance each gun is best used at. */
const FIGHT_METRES: Readonly<Record<WeaponId, number>> = {
  pulse_rifle: 16,
  heavy_rifle: 18,
  vortex_smg: 10,
  arc_pistol: 12,
  plasma_shotgun: 6,
  rail_sniper: 30,
};

const LOOK_SECONDS = 0.1;
/** Either side of where the bot faces. */
const VIEW_HALF_ANGLE = Math.PI / 3;
/** Someone this close is noticed in any direction. */
const TOUCH_METRES = 3;
/** How long a lost player stays interesting. */
const MEMORY_SECONDS = 7;
/** Good enough to pull the trigger, before the aim error. */
const FIRE_ANGLE = 0.09;
const ARRIVED_METRES = 0.45;
/** Travelling without getting this far in this time means something is in the way. */
const PROGRESS_METRES = 0.8;
const STUCK_SECONDS = 0.8;

function randomBetween(random: () => number, low: number, high: number): number {
  return low + random() * (high - low);
}

/** Looks, thinks, walks and pulls the trigger; the match decides what it hits. */
export class PracticeBot {
  readonly health = new HealthComponent(GAME_CONFIG.startingHealth);
  readonly colliderHandle: number;
  respawnSeconds = 0;
  kills = 0;
  deaths = 0;

  private readonly controller: PlayerController;
  private weapon = new WeaponInstance(WEAPONS.pulse_rifle);
  private readonly accuracy = new ShotAccuracy();
  private yaw = 0;
  private pitch = 0;
  private clockSeconds = 0;
  private velocity = { x: 0, z: 0 };

  private lookIn = 0;
  private canSeeTarget = false;
  private seenSeconds = 0;
  private lastSeen: { readonly at: Point; readonly clock: number } | null = null;
  private aimOffset = { yaw: 0, pitch: 0 };
  private newOffsetIn = 0;
  private burstLeft = 0;
  private nextBurstAt = 0;

  private path: Point[] = [];
  private waitSeconds = 0;
  private side = 1;
  private sideSeconds = 0;
  private isDucking = false;
  private progress = { x: 0, z: 0, seconds: 0 };

  constructor(
    readonly id: string,
    readonly name: string,
    private readonly characterId: number,
    private readonly skill: BotSkill,
    private readonly physicsWorld: PhysicsWorld,
    private readonly paths: ArenaPaths,
    private readonly random: () => number
  ) {
    this.controller = new PlayerController(physicsWorld, {
      getOrientation: () => ({ yaw: this.yaw, pitch: this.pitch }),
      setOrientation: () => {},
      setOrientationFromQuaternion: () => {},
      updatePosition: () => {},
    });
    this.colliderHandle = this.controller.getCollider().handle;
  }

  isAlive(): boolean {
    return !this.health.isDead();
  }

  isAttacking(): boolean {
    return this.isAlive() && this.canSeeTarget && this.burstLeft > 0;
  }

  getCollider(): RAPIER.Collider {
    return this.controller.getCollider();
  }

  getFeet(): Point {
    return this.controller.getFeetPosition();
  }

  getTop(): number {
    return this.controller.getTop();
  }

  spawn(at: Point, yaw: number): void {
    this.health.reset();
    this.yaw = yaw;
    this.pitch = 0;
    this.controller.getCollider().setEnabled(true);
    this.controller.setAuthoritativeState({
      positionX: at.x,
      positionY: at.y + 0.05,
      positionZ: at.z,
      velocityY: 0,
      isCrouching: false,
      isGrounded: false,
      wasJumpPressed: false,
    });
    const { weapons } = this.skill;
    const weaponId = weapons[Math.floor(this.random() * weapons.length)];
    this.weapon = new WeaponInstance(WEAPONS[weaponId]);
    this.accuracy.reset();
    this.velocity = { x: 0, z: 0 };
    this.canSeeTarget = false;
    this.seenSeconds = 0;
    this.lastSeen = null;
    this.burstLeft = 0;
    this.path = [];
    this.waitSeconds = 0;
  }

  die(respawnSeconds: number): void {
    this.deaths++;
    this.respawnSeconds = respawnSeconds;
    this.velocity = { x: 0, z: 0 };
    this.canSeeTarget = false;
    this.controller.getCollider().setEnabled(false);
  }

  /** Heard a shot or got hit: turns around and comes to have a look. */
  alert(at: Point): void {
    if (!this.canSeeTarget) {
      this.lastSeen = { at, clock: this.clockSeconds };
      this.path = [];
      this.waitSeconds = 0;
    }
  }

  step(
    deltaSeconds: number,
    target: BotTarget | null,
    mayFire: boolean
  ): BotShot | null {
    this.clockSeconds += deltaSeconds;
    this.lookIn -= deltaSeconds;
    if (this.lookIn <= 0) {
      this.lookIn += LOOK_SECONDS;
      this.look(target);
    }
    this.canSeeTarget &&= target !== null;
    if (this.weapon.updateReload(deltaSeconds)) {
      // Bots never run dry.
      this.weapon.reserveAmmo = this.weapon.definition.reserveAmmo;
    }

    const before = this.getFeet();
    const onTarget = this.turn(deltaSeconds, target);
    const wish = this.canSeeTarget && target
      ? this.fightMove(deltaSeconds, before, target.feet)
      : this.travelMove(deltaSeconds, before, target);
    this.walk(deltaSeconds, before, wish);

    return target && onTarget ? this.trigger(mayFire) : null;
  }

  getSnapshot(): PlayerStateSnapshot {
    const feet = this.getFeet();
    const state = this.controller.getSimulationState();
    return {
      sessionId: this.id,
      name: this.name,
      characterId: this.characterId,
      isSpawnProtected: false,
      joinedAt: 0,
      positionX: feet.x,
      positionY: feet.y,
      positionZ: feet.z,
      velocityX: this.velocity.x,
      velocityY: state.isGrounded ? 0 : state.verticalVelocity,
      velocityZ: this.velocity.z,
      yaw: this.yaw,
      pitch: this.pitch,
      health: this.health.getCurrentHealth(),
      maxHealth: this.health.maxHealth,
      isMoving: Math.hypot(this.velocity.x, this.velocity.z) > 0.1,
      isSprinting: state.isSprinting,
      isCrouching: state.isCrouching,
      peek: 0,
      isGrounded: state.isGrounded,
      isAlive: this.isAlive(),
      lastProcessedInputSequence: 0,
      equippedWeaponId: this.weapon.definition.id,
      isReloading: this.weapon.isReloading,
      kills: this.kills,
      deaths: this.deaths,
      score: this.kills,
      isReady: true,
      isConnected: true,
      rematchVote: false,
      team: 0,
    };
  }

  dispose(): void {
    this.controller.dispose();
  }

  private getEyes(): Point {
    const { x, y, z } = this.getFeet();
    const height = this.controller.getIsCrouching()
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    return { x, y: y + height, z };
  }

  private bearingTo(point: Point): { yaw: number; pitch: number; distance: number } {
    const eyes = this.getEyes();
    const dx = point.x - eyes.x;
    const dy = point.y - eyes.y;
    const dz = point.z - eyes.z;
    const flat = Math.hypot(dx, dz);
    return {
      yaw: Math.atan2(-dx, -dz),
      pitch: Math.atan2(dy, flat),
      distance: Math.hypot(flat, dy),
    };
  }

  private look(target: BotTarget | null): void {
    this.canSeeTarget = target !== null && this.canSee(target);
    if (this.canSeeTarget && target) {
      this.seenSeconds += LOOK_SECONDS;
      this.lastSeen = { at: target.feet, clock: this.clockSeconds };
    } else {
      // Peeking again soon does not surprise a bot all over.
      this.seenSeconds = Math.max(0, this.seenSeconds - LOOK_SECONDS / 2);
    }
  }

  private canSee(target: BotTarget): boolean {
    const chest = chestOf(target);
    const { yaw, distance } = this.bearingTo(chest);
    if (
      distance > TOUCH_METRES &&
      Math.abs(shortestAngleDelta(this.yaw, yaw)) > VIEW_HALF_ANGLE
    ) {
      return false;
    }
    return this.isClearTo(chest, target) || this.isClearTo(eyesOf(target), target);
  }

  private isClearTo(point: Point, target: BotTarget): boolean {
    const eyes = this.getEyes();
    const dx = point.x - eyes.x;
    const dy = point.y - eyes.y;
    const dz = point.z - eyes.z;
    const distance = Math.hypot(dx, dy, dz) || 1;
    const hit = castFromBot(
      this.physicsWorld,
      eyes,
      { x: dx / distance, y: dy / distance, z: dz / distance },
      distance + 1,
      this.controller.getCollider(),
      target
    );
    return hit?.colliderHandle === target.colliderHandle;
  }

  /** True once the gun points at the player closely enough to fire. */
  private turn(deltaSeconds: number, target: BotTarget | null): boolean {
    this.newOffsetIn -= deltaSeconds;
    if (this.newOffsetIn <= 0) {
      this.newOffsetIn = randomBetween(this.random, 0.2, 0.45);
      // The first moments of a fight are the least accurate.
      const size = this.skill.aimError * (1 + Math.exp(-this.seenSeconds));
      this.aimOffset = {
        yaw: randomBetween(this.random, -size, size),
        pitch: randomBetween(this.random, -size, size) * 0.6,
      };
    }

    const { skill } = this;
    if (this.canSeeTarget && target) {
      const aim = this.bearingTo(chestOf(target));
      this.turnTo(
        aim.yaw + this.aimOffset.yaw,
        aim.pitch + this.aimOffset.pitch,
        skill.tracking,
        deltaSeconds
      );
      return (
        Math.abs(shortestAngleDelta(this.yaw, aim.yaw)) <
          FIRE_ANGLE + skill.aimError &&
        Math.abs(this.pitch - aim.pitch) < FIRE_ANGLE + skill.aimError
      );
    }
    const memory = this.getMemory();
    if (memory && memory.age < 1.5) {
      const { x, y, z } = memory.at;
      const { yaw, pitch } = this.bearingTo({ x, y: y + 1.2, z });
      this.turnTo(yaw, pitch, skill.tracking, deltaSeconds);
    } else if (Math.hypot(this.velocity.x, this.velocity.z) > 0.5) {
      const ahead = this.path[0] ?? this.getFeet();
      const { yaw } = this.bearingTo(ahead);
      this.turnTo(yaw, 0, 7, deltaSeconds);
    } else {
      this.turnTo(this.yaw + this.side, 0, 1.2, deltaSeconds);
    }
    return false;
  }

  private turnTo(
    yaw: number,
    pitch: number,
    eagerness: number,
    deltaSeconds: number
  ): void {
    const most = this.skill.turnRadiansPerSecond * deltaSeconds;
    const share = Math.min(1, eagerness * deltaSeconds);
    const limit = (delta: number) =>
      Math.max(-most, Math.min(most, delta * share));
    this.yaw += limit(shortestAngleDelta(this.yaw, yaw));
    this.pitch += limit(pitch - this.pitch);
  }

  private getMemory(): { readonly at: Point; readonly age: number } | null {
    const age = this.lastSeen
      ? this.clockSeconds - this.lastSeen.clock
      : Infinity;
    return this.lastSeen && age < MEMORY_SECONDS
      ? { at: this.lastSeen.at, age }
      : null;
  }

  private trigger(mayFire: boolean): BotShot | null {
    const { weapon, skill, clockSeconds } = this;
    if (weapon.ammoInMagazine === 0) {
      weapon.startReload();
      return null;
    }
    if (this.burstLeft === 0) {
      const isReady =
        mayFire &&
        this.seenSeconds >= skill.reactionSeconds &&
        clockSeconds >= this.nextBurstAt;
      if (!isReady) {
        return null;
      }
      // Slow guns are aimed again after every shot.
      this.burstLeft =
        weapon.definition.rpm < 200
          ? 1
          : Math.ceil(skill.burstShots * randomBetween(this.random, 0.6, 1.3));
    }
    if (!weapon.consumeShot(clockSeconds * 1000)) {
      return null;
    }
    if (--this.burstLeft === 0) {
      this.nextBurstAt =
        clockSeconds +
        skill.burstPauseSeconds * randomBetween(this.random, 0.7, 1.4);
    }
    const { definition } = weapon;
    const spread = this.accuracy.getSpreadRadians(definition);
    this.accuracy.recordShot(definition);
    return {
      origin: this.getEyes(),
      yaw: this.yaw,
      pitch: this.pitch,
      spread,
      weapon: definition,
    };
  }

  /** Sidesteps, and closes in or backs off to where its gun works best. */
  private fightMove(deltaSeconds: number, feet: Point, target: Point): Wish {
    this.path = [];
    this.sideSeconds -= deltaSeconds;
    if (this.sideSeconds <= 0) {
      this.sideSeconds = randomBetween(this.random, 0.5, 1.3);
      const roll = this.random();
      this.side = roll < 0.4 ? 1 : roll < 0.8 ? -1 : 0;
      this.isDucking = this.skill.crouches && this.random() < 0.2;
    }
    const range = FIGHT_METRES[this.weapon.definition.id];
    const dx = target.x - feet.x;
    const dz = target.z - feet.z;
    const distance = Math.hypot(dx, dz) || 1;
    const closer =
      distance > range * 1.3 ? 1 : distance < range * 0.6 ? -1 : 0;
    const x = (dx * closer - dz * this.side) / distance;
    const z = (dz * closer + dx * this.side) / distance;
    if (
      (x !== 0 || z !== 0) &&
      !this.paths.canWalkStraight(feet, { x: feet.x + x, y: feet.y, z: feet.z + z })
    ) {
      // A wall or an edge: try the other way next time.
      this.side = -this.side;
      return { x: 0, z: 0, sprint: false, crouch: this.isDucking };
    }
    return { x, z, sprint: false, crouch: this.isDucking };
  }

  private travelMove(
    deltaSeconds: number,
    feet: Point,
    target: BotTarget | null
  ): Wish {
    if (this.weapon.ammoInMagazine < this.weapon.definition.magazineSize / 2) {
      this.weapon.startReload();
    }
    this.waitSeconds -= deltaSeconds;
    if (this.waitSeconds > 0) {
      return STAND_STILL;
    }
    while (
      this.path.length > 0 &&
      Math.hypot(this.path[0].x - feet.x, this.path[0].z - feet.z) <
        ARRIVED_METRES
    ) {
      this.path.shift();
      if (this.path.length === 0) {
        this.lastSeen = null;
        this.side = this.random() < 0.5 ? 1 : -1;
        this.waitSeconds = randomBetween(this.random, 0.2, 1.2);
        return STAND_STILL;
      }
    }
    if (this.path.length === 0) {
      this.path = this.paths.findPath(feet, this.pickGoal(target));
      if (this.path.length === 0) {
        this.waitSeconds = 0.5;
        return STAND_STILL;
      }
    }
    const next = this.path[0];
    const distance = Math.hypot(next.x - feet.x, next.z - feet.z) || 1;
    return {
      x: (next.x - feet.x) / distance,
      z: (next.z - feet.z) / distance,
      // Careful around the place where the player was last seen.
      sprint: !this.getMemory() && (this.path.length > 1 || distance > 5),
      crouch: false,
    };
  }

  /** Where the player was, or else somewhere around them, so it never gets quiet. */
  private pickGoal(target: BotTarget | null): Point {
    const memory = this.getMemory();
    if (memory) {
      return memory.at;
    }
    const points = this.paths.getPoints();
    let best = points[0];
    let bestScore = Infinity;
    for (let i = 0; i < 8; i++) {
      const point = points[Math.floor(this.random() * points.length)];
      const score = target
        ? Math.abs(Math.hypot(point.x - target.feet.x, point.z - target.feet.z) - 8)
        : this.random();
      if (score < bestScore) {
        best = point;
        bestScore = score;
      }
    }
    return best;
  }

  private walk(deltaSeconds: number, before: Point, wish: Wish): void {
    const forward = -Math.sin(this.yaw) * wish.x - Math.cos(this.yaw) * wish.z;
    const right = Math.cos(this.yaw) * wish.x - Math.sin(this.yaw) * wish.z;
    const isStuck = this.updateProgress(deltaSeconds, before, wish);
    if (isStuck) {
      this.path = [];
    }
    this.controller.replayStep(deltaSeconds, {
      sequence: 0,
      forward,
      right,
      yaw: this.yaw,
      pitch: this.pitch,
      isSprinting: wish.sprint && forward > 0.7,
      isCrouching: wish.crouch,
      // Something is in the way: hop, and look for another route.
      jump: isStuck,
    });
    const after = this.getFeet();
    this.velocity = {
      x: (after.x - before.x) / deltaSeconds,
      z: (after.z - before.z) / deltaSeconds,
    };
    this.accuracy.step(this.controller.getStance(), this.canSeeTarget, deltaSeconds);
  }

  /** True when the way has been blocked for a while. */
  private updateProgress(deltaSeconds: number, feet: Point, wish: Wish): boolean {
    const { x, z, seconds } = this.progress;
    const isTravelling = this.path.length > 0 && (wish.x !== 0 || wish.z !== 0);
    if (!isTravelling || Math.hypot(feet.x - x, feet.z - z) > PROGRESS_METRES) {
      this.progress = { x: feet.x, z: feet.z, seconds: 0 };
      return false;
    }
    const isStuck = seconds > STUCK_SECONDS;
    this.progress = { x, z, seconds: isStuck ? 0 : seconds + deltaSeconds };
    return isStuck;
  }
}

interface Wish {
  /** A direction in the arena, not longer than one. */
  readonly x: number;
  readonly z: number;
  readonly sprint: boolean;
  readonly crouch: boolean;
}

const STAND_STILL: Wish = { x: 0, z: 0, sprint: false, crouch: false };

/** A point in the middle of the player, moved along if they lean. */
function pointOn({ feet, isCrouching, leaning }: BotTarget, drop: number): Point {
  const height = (isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT) - drop;
  const { capsuleRadius } = MOVEMENT_CONFIG;
  const { x, y, z } = leaning?.axis ?? { x: 0, y: 1, z: 0 };
  const length = height - capsuleRadius;
  return {
    x: feet.x + x * length,
    y: feet.y + capsuleRadius + y * length,
    z: feet.z + z * length,
  };
}

function eyesOf(target: BotTarget): Point {
  return pointOn(target, 0);
}

function chestOf(target: BotTarget): Point {
  return pointOn(target, 0.4);
}

/** The first thing a bot's look or bullet meets, with the player where they lean. */
export function castFromBot(
  physicsWorld: PhysicsWorld,
  origin: Point,
  direction: Point,
  maxDistance: number,
  own: RAPIER.Collider,
  target: BotTarget | null
): RaycastHit | null {
  const leaning = target?.leaning;
  if (!target || !leaning) {
    return physicsWorld.castRayWithNormal(origin, direction, maxDistance, own);
  }
  const { colliderHandle } = target;
  const other = physicsWorld.castRayWithNormal(
    origin,
    direction,
    maxDistance,
    own,
    colliderHandle
  );
  const hit = leaning.castRay(origin, direction, other?.distance ?? maxDistance);
  if (!hit) {
    return other;
  }
  const { timeOfImpact: distance, normal } = hit;
  return {
    distance,
    colliderHandle,
    normal,
    point: {
      x: origin.x + direction.x * distance,
      y: origin.y + direction.y * distance,
      z: origin.z + direction.z * distance,
    },
  };
}
