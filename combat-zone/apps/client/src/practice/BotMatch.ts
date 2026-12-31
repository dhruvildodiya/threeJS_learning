import {
  COMBAT_CONFIG,
  depthBelowTop,
  GAME_CONFIG,
  type WeaponDefinition,
  type WeaponId,
} from "@combat-zone/game-config";
import type {
  PlayerStateSnapshot,
  ShotHitResult,
  WeaponShotEvent,
} from "@combat-zone/shared";
import type { PhysicsWorld } from "../physics/PhysicsWorld";
import type { PelletShotResult } from "../weapons/WeaponShooter";
import type { ArenaPaths, Point } from "./ArenaPaths";
import { BOT_SKILLS, type BotLevel } from "./botSkill";
import {
  castFromBot,
  PracticeBot,
  type BotShot,
  type BotTarget,
} from "./PracticeBot";

const BOTS = [
  { name: "Bot Viper", characterId: 0 },
  { name: "Bot Echo", characterId: 1 },
  { name: "Bot Rook", characterId: 3 },
] as const;
/** Offline there is no session, but kills still need two names. */
export const PRACTICE_PLAYER_ID = "practice-player";
/** Bots nearer than this hear the player fire. */
const HEARING_METRES = 28;
/** Nobody appears closer to the player than this if there is another place. */
const SPAWN_METRES = 16;

export interface BotMatchEvents {
  readonly onShot: (event: WeaponShotEvent) => void;
  readonly onPlayerHit: (hit: PlayerHit) => void;
}

export interface PlayerHit {
  readonly bot: PracticeBot;
  readonly weaponId: WeaponId;
  readonly shotSequence: number;
  readonly damage: number;
  readonly isHeadshot: boolean;
}

/** What one shot of the player did to one bot. */
export interface BotHit {
  readonly bot: PracticeBot;
  readonly damage: number;
  readonly isHeadshot: boolean;
  readonly isKill: boolean;
  readonly point: Point;
}

/** Enemies for the practice range. They live on this device, not on the server. */
export class BotMatch {
  private readonly bots: PracticeBot[];
  private readonly attackers: number;
  private shotSequence = 0;

  constructor(
    private readonly physicsWorld: PhysicsWorld,
    private readonly paths: ArenaPaths,
    level: BotLevel,
    private readonly events: BotMatchEvents,
    playerFeet: Point,
    private readonly random: () => number = Math.random
  ) {
    const skill = BOT_SKILLS[level];
    this.attackers = skill.attackers;
    this.bots = BOTS.map(
      ({ name, characterId }) =>
        new PracticeBot(
          `bot:${name}`,
          name,
          characterId,
          skill,
          physicsWorld,
          paths,
          random
        )
    );
    for (const bot of this.bots) {
      this.spawn(bot, playerFeet);
    }
  }

  getSnapshots(): PlayerStateSnapshot[] {
    return this.bots.map((bot) => bot.getSnapshot());
  }

  hasCollider(handle: number): boolean {
    return this.bots.some((bot) => bot.colliderHandle === handle);
  }

  /** Pass no target while the player is dead or cannot be hurt yet. */
  step(deltaSeconds: number, playerFeet: Point, target: BotTarget | null): void {
    for (const bot of this.bots) {
      if (!bot.isAlive()) {
        bot.respawnSeconds -= deltaSeconds;
        if (bot.respawnSeconds <= 0) {
          this.spawn(bot, playerFeet);
        }
        continue;
      }
      const others = this.bots.filter(
        (other) => other !== bot && other.isAttacking()
      ).length;
      const shot = bot.step(deltaSeconds, target, others < this.attackers);
      if (shot) {
        this.resolveShot(bot, shot, target);
      }
    }
  }

  /** The player fired; returns everyone who got hit. */
  receiveShots(
    shots: readonly PelletShotResult[],
    { damage, headshotMultiplier }: WeaponDefinition,
    origin: Point,
    playerFeet: Point
  ): BotHit[] {
    for (const bot of this.bots) {
      const feet = bot.getFeet();
      if (Math.hypot(feet.x - origin.x, feet.z - origin.z) < HEARING_METRES) {
        bot.alert(playerFeet);
      }
    }
    const hits: BotHit[] = [];
    for (const bot of this.bots) {
      const landed = shots.flatMap(({ hit }) =>
        hit?.colliderHandle === bot.colliderHandle ? [hit] : []
      );
      if (landed.length === 0 || !bot.isAlive()) {
        continue;
      }
      const headY = bot.getTop() - COMBAT_CONFIG.headZoneHeight;
      let total = 0;
      let isHeadshot = false;
      for (const { point } of landed) {
        const isHead = point.y >= headY;
        isHeadshot ||= isHead;
        total += Math.round(damage * (isHead ? headshotMultiplier : 1));
      }
      const { applied, destroyed } = bot.health.applyDamage(total);
      if (destroyed) {
        bot.die(GAME_CONFIG.respawnDelaySeconds);
      } else {
        bot.alert(playerFeet);
      }
      hits.push({
        bot,
        damage: applied,
        isHeadshot,
        isKill: destroyed,
        point: landed[0].point,
      });
    }
    return hits;
  }

  /** The corner the bots are furthest from, for the player to come back in. */
  pickPlayerSpawn(spawns: readonly Point[]): number {
    const room = spawns.map((spawn) =>
      Math.min(
        ...this.bots
          .filter((bot) => bot.isAlive())
          .map((bot) => distanceBetween(bot.getFeet(), spawn))
      )
    );
    return room.indexOf(Math.max(...room));
  }

  dispose(): void {
    for (const bot of this.bots) {
      bot.dispose();
    }
  }

  private spawn(bot: PracticeBot, playerFeet: Point): void {
    const points = this.paths.getPoints();
    let best = points[0];
    let bestRoom = -1;
    for (let i = 0; i < 24 && bestRoom < SPAWN_METRES; i++) {
      const point = points[Math.floor(this.random() * points.length)];
      const nearestBot = Math.min(
        ...this.bots
          .filter((other) => other !== bot && other.isAlive())
          .map((other) => distanceBetween(other.getFeet(), point))
      );
      const room = nearestBot < 3 ? 0 : distanceBetween(playerFeet, point);
      if (room > bestRoom) {
        best = point;
        bestRoom = room;
      }
    }
    bot.spawn(
      best,
      Math.atan2(best.x - playerFeet.x, best.z - playerFeet.z)
    );
  }

  private resolveShot(
    bot: PracticeBot,
    { origin, yaw, pitch, spread, weapon }: BotShot,
    target: BotTarget | null
  ): void {
    const shotSequence = this.shotSequence++;
    const aim = directionOf(yaw, pitch);
    const hits: ShotHitResult[] = [];
    let damage = 0;
    let isHeadshot = false;
    for (let pelletIndex = 0; pelletIndex < weapon.pellets; pelletIndex++) {
      const angle = this.random() * Math.PI * 2;
      const radius = Math.sqrt(this.random()) * spread;
      const direction = directionOf(
        yaw + (Math.cos(angle) * radius) / Math.max(0.2, Math.cos(pitch)),
        pitch + Math.sin(angle) * radius
      );
      const hit = castFromBot(
        this.physicsWorld,
        origin,
        direction,
        weapon.maxRange,
        bot.getCollider(),
        target
      );
      const distance = hit?.distance ?? weapon.maxRange;
      const base = {
        shooterSessionId: bot.id,
        shotSequence,
        weaponId: weapon.id,
        pelletIndex,
        positionX: origin.x + direction.x * distance,
        positionY: origin.y + direction.y * distance,
        positionZ: origin.z + direction.z * distance,
        distance,
      };
      if (!hit) {
        hits.push({ ...base, hitType: "miss" });
        continue;
      }
      const normals = {
        normalX: hit.normal.x,
        normalY: hit.normal.y,
        normalZ: hit.normal.z,
      };
      if (target && hit.colliderHandle === target.colliderHandle) {
        const { leaning, top } = target;
        const depth = leaning
          ? depthBelowTop(
              hit.point,
              leaning.centre,
              leaning.halfHeight,
              leaning.axis
            )
          : top - hit.point.y;
        const isHead = depth <= COMBAT_CONFIG.headZoneHeight;
        isHeadshot ||= isHead;
        damage += Math.round(
          weapon.damage * (isHead ? weapon.headshotMultiplier : 1)
        );
        hits.push({
          ...base,
          ...normals,
          hitType: "player",
          targetSessionId: PRACTICE_PLAYER_ID,
          isHeadshot: isHead,
        });
      } else {
        // Bots only stop each other's bullets.
        const other = this.bots.find(
          ({ colliderHandle }) => colliderHandle === hit.colliderHandle
        );
        hits.push(
          other
            ? { ...base, ...normals, hitType: "player", targetSessionId: other.id }
            : { ...base, ...normals, hitType: "environment" }
        );
      }
    }
    this.events.onShot({
      shooterSessionId: bot.id,
      weaponId: weapon.id,
      shotSequence,
      originX: origin.x,
      originY: origin.y,
      originZ: origin.z,
      dirX: aim.x,
      dirY: aim.y,
      dirZ: aim.z,
      hits,
    });
    if (damage > 0) {
      this.events.onPlayerHit({
        bot,
        weaponId: weapon.id,
        shotSequence,
        damage,
        isHeadshot,
      });
    }
  }
}

function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function directionOf(yaw: number, pitch: number): Point {
  return {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
}
