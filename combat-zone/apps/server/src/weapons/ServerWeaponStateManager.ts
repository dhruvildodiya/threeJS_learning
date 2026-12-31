import {
  getPeekOffset,
  WEAPONS,
  WEAPON_LIST,
  type WeaponId,
} from "@combat-zone/game-config";
import {
  WeaponFireRequestSchema,
  WeaponReloadRequestSchema,
  WeaponSwitchRequestSchema,
  type OwnerWeaponEntry,
  type OwnerWeaponStateSnapshot,
  type WeaponShotEvent,
} from "@combat-zone/shared";
import { getEyeHeight } from "../physics/ServerPlayerPhysics.js";
import type { PlayerState } from "../rooms/schema/GameRoomState.js";

export const WEAPON_ACTION_RATE_LIMIT_BURST = 10;
export const WEAPON_ACTION_RATE_LIMIT_PER_SECOND = 15;
export const FIRE_RATE_LIMIT_BURST = 20;
export const FIRE_RATE_LIMIT_PER_SECOND = 30;
/** Shots may arrive this much early (network jitter) without being dropped. */
const FIRE_JITTER_TOLERANCE_MS = 45;

export type WeaponActionRejectionReason =
  | "unknown_player"
  | "player_dead"
  | "rate_limited"
  | "invalid_payload"
  | "already_equipped"
  | "already_reloading"
  | "magazine_full"
  | "reserve_empty";

export type FireRejectionReason =
  | "unknown_player"
  | "player_dead"
  | "rate_limited"
  | "invalid_payload"
  | "outdated_sequence"
  | "reloading"
  | "empty_magazine"
  | "trigger_not_released"
  | "fire_rate_limited";

export type WeaponActionResult =
  | { readonly accepted: true; readonly snapshot: OwnerWeaponStateSnapshot }
  | { readonly accepted: false; readonly reason: WeaponActionRejectionReason };

export type PendingShotEvent = Omit<WeaponShotEvent, "hits">;

export type FireResult =
  | {
      readonly accepted: true;
      readonly ownerSnapshot: OwnerWeaponStateSnapshot;
      readonly shotEvent: PendingShotEvent;
      readonly viewTick: number | null;
    }
  | { readonly accepted: false; readonly reason: FireRejectionReason };

interface WeaponAmmoState {
  ammoInMagazine: number;
  reserveAmmo: number;
}

interface PlayerWeaponState {
  equippedWeaponId: WeaponId;
  readonly weapons: Map<WeaponId, WeaponAmmoState>;
  isReloading: boolean;
  reloadRemainingSeconds: number;
  reloadDurationSeconds: number;
  lastAcceptedShotSequence: number | null;
  nextAllowedFireAtMs: number;
  tokens: number;
  lastRefillMs: number;
  fireTokens: number;
  lastFireRefillMs: number;
}

export class ServerWeaponStateManager {
  private readonly states = new Map<string, PlayerWeaponState>();

  addPlayer(
    sessionId: string,
    nowMs: number = Date.now()
  ): OwnerWeaponStateSnapshot {
    const weapons = new Map<WeaponId, WeaponAmmoState>();
    for (const def of WEAPON_LIST) {
      weapons.set(def.id, {
        ammoInMagazine: def.magazineSize,
        reserveAmmo: def.reserveAmmo,
      });
    }

    const state: PlayerWeaponState = {
      equippedWeaponId: WEAPON_LIST[0].id,
      weapons,
      isReloading: false,
      reloadRemainingSeconds: 0,
      reloadDurationSeconds: 0,
      lastAcceptedShotSequence: null,
      nextAllowedFireAtMs: 0,
      tokens: WEAPON_ACTION_RATE_LIMIT_BURST,
      lastRefillMs: nowMs,
      fireTokens: FIRE_RATE_LIMIT_BURST,
      lastFireRefillMs: nowMs,
    };

    this.states.set(sessionId, state);
    return this.toOwnerSnapshot(state);
  }

  /** Refills everything. Mid-match respawns keep the weapon the player had chosen. */
  resetPlayer(
    sessionId: string,
    keepEquippedWeapon = false
  ): OwnerWeaponStateSnapshot | null {
    const state = this.states.get(sessionId);
    if (!state) {
      return null;
    }

    for (const def of WEAPON_LIST) {
      state.weapons.set(def.id, {
        ammoInMagazine: def.magazineSize,
        reserveAmmo: def.reserveAmmo,
      });
    }
    if (!keepEquippedWeapon) {
      state.equippedWeaponId = WEAPON_LIST[0].id;
    }
    state.isReloading = false;
    state.reloadRemainingSeconds = 0;
    state.reloadDurationSeconds = 0;
    state.lastAcceptedShotSequence = null;
    state.nextAllowedFireAtMs = 0;
    state.fireTokens = FIRE_RATE_LIMIT_BURST;

    return this.toOwnerSnapshot(state);
  }

  removePlayer(sessionId: string): boolean {
    return this.states.delete(sessionId);
  }

  hasPlayer(sessionId: string): boolean {
    return this.states.has(sessionId);
  }

  clear(): void {
    this.states.clear();
  }

  handleSwitchRequest(
    sessionId: string,
    payload: unknown,
    isAlive: boolean,
    nowMs: number = Date.now()
  ): WeaponActionResult {
    const state = this.states.get(sessionId);
    if (!state) {
      return { accepted: false, reason: "unknown_player" };
    }
    if (!isAlive) {
      return { accepted: false, reason: "player_dead" };
    }
    if (!this.consumeRateToken(state, nowMs)) {
      return { accepted: false, reason: "rate_limited" };
    }

    const parsed = WeaponSwitchRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { accepted: false, reason: "invalid_payload" };
    }

    const targetId: WeaponId = parsed.data.weaponId;
    if (!state.weapons.has(targetId) || !(targetId in WEAPONS)) {
      return { accepted: false, reason: "invalid_payload" };
    }
    if (state.equippedWeaponId === targetId) {
      return { accepted: false, reason: "already_equipped" };
    }

    if (state.isReloading) {
      state.isReloading = false;
      state.reloadRemainingSeconds = 0;
      state.reloadDurationSeconds = 0;
    }

    state.equippedWeaponId = targetId;
    return { accepted: true, snapshot: this.toOwnerSnapshot(state) };
  }

  handleReloadRequest(
    sessionId: string,
    payload: unknown,
    isAlive: boolean,
    nowMs: number = Date.now()
  ): WeaponActionResult {
    const state = this.states.get(sessionId);
    if (!state) {
      return { accepted: false, reason: "unknown_player" };
    }
    if (!isAlive) {
      return { accepted: false, reason: "player_dead" };
    }
    if (!this.consumeRateToken(state, nowMs)) {
      return { accepted: false, reason: "rate_limited" };
    }

    const parsed = WeaponReloadRequestSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      return { accepted: false, reason: "invalid_payload" };
    }

    if (state.isReloading) {
      return { accepted: false, reason: "already_reloading" };
    }

    const def = WEAPONS[state.equippedWeaponId];
    const ammo = state.weapons.get(state.equippedWeaponId);
    if (!ammo) {
      return { accepted: false, reason: "unknown_player" };
    }
    if (ammo.ammoInMagazine >= def.magazineSize) {
      return { accepted: false, reason: "magazine_full" };
    }
    if (ammo.reserveAmmo <= 0) {
      return { accepted: false, reason: "reserve_empty" };
    }

    state.isReloading = true;
    state.reloadDurationSeconds = def.reloadTimeSeconds;
    state.reloadRemainingSeconds = def.reloadTimeSeconds;

    return { accepted: true, snapshot: this.toOwnerSnapshot(state) };
  }

  handleFireRequest(
    sessionId: string,
    payload: unknown,
    playerState: PlayerState,
    nowMs: number = Date.now()
  ): FireResult {
    const state = this.states.get(sessionId);
    if (!state) {
      return { accepted: false, reason: "unknown_player" };
    }
    if (!playerState.isAlive) {
      return { accepted: false, reason: "player_dead" };
    }
    if (!this.consumeFireToken(state, nowMs)) {
      return { accepted: false, reason: "rate_limited" };
    }

    const parsed = WeaponFireRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { accepted: false, reason: "invalid_payload" };
    }

    const req = parsed.data;
    if (
      state.lastAcceptedShotSequence !== null &&
      req.shotSequence <= state.lastAcceptedShotSequence
    ) {
      return { accepted: false, reason: "outdated_sequence" };
    }

    if (state.isReloading) {
      return { accepted: false, reason: "reloading" };
    }

    const def = WEAPONS[state.equippedWeaponId];
    const ammo = state.weapons.get(state.equippedWeaponId);
    if (!ammo) {
      return { accepted: false, reason: "unknown_player" };
    }
    if (ammo.ammoInMagazine <= 0) {
      return { accepted: false, reason: "empty_magazine" };
    }
    if (def.fireMode === "single" && !req.isNewTriggerPress) {
      return { accepted: false, reason: "trigger_not_released" };
    }
    const intervalMs = 60_000 / def.rpm;
    const toleranceMs = Math.min(FIRE_JITTER_TOLERANCE_MS, intervalMs * 0.6);
    if (nowMs < state.nextAllowedFireAtMs - toleranceMs) {
      return { accepted: false, reason: "fire_rate_limited" };
    }

    ammo.ammoInMagazine = Math.max(0, ammo.ammoInMagazine - 1);
    state.lastAcceptedShotSequence = req.shotSequence;
    // Schedule from when the shot was due, so early arrivals never raise the average rate.
    state.nextAllowedFireAtMs =
      Math.max(nowMs, state.nextAllowedFireAtMs) + intervalMs;

    const eyeHeight = getEyeHeight(playerState.isCrouching);
    // Not the yaw of the request: the walls were only checked for this one.
    const lean = getPeekOffset(playerState.peek, eyeHeight, playerState.yaw);
    const cosPitch = Math.cos(req.pitch);
    let dirX = -Math.sin(req.yaw) * cosPitch;
    let dirY = Math.sin(req.pitch);
    let dirZ = -Math.cos(req.yaw) * cosPitch;
    const len = Math.hypot(dirX, dirY, dirZ);
    if (len > 0) {
      dirX /= len;
      dirY /= len;
      dirZ /= len;
    }

    const shotEvent: PendingShotEvent = {
      shooterSessionId: sessionId,
      weaponId: state.equippedWeaponId,
      shotSequence: req.shotSequence,
      originX: playerState.positionX + lean.x,
      originY: playerState.positionY + eyeHeight + lean.y,
      originZ: playerState.positionZ + lean.z,
      dirX,
      dirY,
      dirZ,
    };

    return {
      accepted: true,
      ownerSnapshot: this.toOwnerSnapshot(state),
      shotEvent,
      viewTick: req.viewTick ?? null,
    };
  }

  cancelReload(sessionId: string): boolean {
    const state = this.states.get(sessionId);
    if (!state || !state.isReloading) {
      return false;
    }
    state.isReloading = false;
    state.reloadRemainingSeconds = 0;
    state.reloadDurationSeconds = 0;
    return true;
  }

  /**
   * Advances active reloads using authoritative server elapsed time.
   * Synchronizes public equippedWeaponId/isReloading onto PlayerState only when changed.
   * Returns sessionIds whose private owner weapon state changed and should be resent.
   */
  update(
    deltaSeconds: number,
    players: Map<string, PlayerState>
  ): string[] {
    const clampedDelta = Math.max(0, deltaSeconds);
    const updatedSessionIds: string[] = [];

    for (const [sessionId, playerState] of players.entries()) {
      const state = this.states.get(sessionId);
      if (!state) {
        continue;
      }

      let ownerStateChanged = false;

      if (!playerState.isAlive) {
        if (state.isReloading) {
          state.isReloading = false;
          state.reloadRemainingSeconds = 0;
          state.reloadDurationSeconds = 0;
          ownerStateChanged = true;
        }
      } else if (state.isReloading) {
        state.reloadRemainingSeconds -= clampedDelta;
        if (state.reloadRemainingSeconds <= 0) {
          const def = WEAPONS[state.equippedWeaponId];
          const ammo = state.weapons.get(state.equippedWeaponId);
          if (ammo) {
            const needed = Math.max(0, def.magazineSize - ammo.ammoInMagazine);
            const transfer = Math.min(needed, ammo.reserveAmmo);
            ammo.ammoInMagazine += transfer;
            ammo.reserveAmmo -= transfer;
          }
          state.isReloading = false;
          state.reloadRemainingSeconds = 0;
          state.reloadDurationSeconds = 0;
          ownerStateChanged = true;
        }
      }

      if (playerState.equippedWeaponId !== state.equippedWeaponId) {
        playerState.equippedWeaponId = state.equippedWeaponId;
      }
      if (playerState.isReloading !== state.isReloading) {
        playerState.isReloading = state.isReloading;
      }

      if (ownerStateChanged) {
        updatedSessionIds.push(sessionId);
      }
    }

    return updatedSessionIds;
  }

  getOwnerSnapshot(sessionId: string): OwnerWeaponStateSnapshot | null {
    const state = this.states.get(sessionId);
    return state ? this.toOwnerSnapshot(state) : null;
  }

  private toOwnerSnapshot(state: PlayerWeaponState): OwnerWeaponStateSnapshot {
    const weapons: OwnerWeaponEntry[] = WEAPON_LIST.map((def) => {
      const ammo = state.weapons.get(def.id);
      return {
        weaponId: def.id,
        ammoInMagazine: ammo ? ammo.ammoInMagazine : 0,
        reserveAmmo: ammo ? ammo.reserveAmmo : 0,
      };
    });

    return {
      equippedWeaponId: state.equippedWeaponId,
      isReloading: state.isReloading,
      reloadRemainingSeconds: Math.max(0, state.reloadRemainingSeconds),
      reloadDurationSeconds: state.reloadDurationSeconds,
      weapons,
    };
  }

  private consumeRateToken(state: PlayerWeaponState, nowMs: number): boolean {
    const elapsedSeconds = Math.max(0, (nowMs - state.lastRefillMs) / 1000);
    if (elapsedSeconds > 0) {
      state.tokens = Math.min(
        WEAPON_ACTION_RATE_LIMIT_BURST,
        state.tokens + elapsedSeconds * WEAPON_ACTION_RATE_LIMIT_PER_SECOND
      );
      state.lastRefillMs = nowMs;
    }

    if (state.tokens < 1) {
      return false;
    }
    state.tokens -= 1;
    return true;
  }

  private consumeFireToken(state: PlayerWeaponState, nowMs: number): boolean {
    const elapsedSeconds = Math.max(0, (nowMs - state.lastFireRefillMs) / 1000);
    if (elapsedSeconds > 0) {
      state.fireTokens = Math.min(
        FIRE_RATE_LIMIT_BURST,
        state.fireTokens + elapsedSeconds * FIRE_RATE_LIMIT_PER_SECOND
      );
      state.lastFireRefillMs = nowMs;
    }

    if (state.fireTokens < 1) {
      return false;
    }
    state.fireTokens -= 1;
    return true;
  }
}
