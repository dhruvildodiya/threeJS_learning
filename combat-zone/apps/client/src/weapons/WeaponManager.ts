import {
  WEAPON_LIST,
  type WeaponDefinition,
  type WeaponId,
} from "@combat-zone/game-config";
import type { OwnerWeaponStateSnapshot } from "@combat-zone/shared";

export interface WeaponSnapshot {
  readonly id: WeaponId;
  readonly slot: number;
  readonly name: string;
  readonly definition: WeaponDefinition;
  readonly ammoInMagazine: number;
  readonly reserveAmmo: number;
  readonly isReloading: boolean;
  readonly reloadProgress: number;
  readonly isEmpty: boolean;
}

export interface WeaponManagerSnapshot {
  readonly equipped: WeaponSnapshot | null;
  readonly weapons: readonly WeaponSnapshot[];
}

export class WeaponInstance {
  readonly definition: WeaponDefinition;
  ammoInMagazine: number;
  reserveAmmo: number;
  lastFiredAtMs = Number.NEGATIVE_INFINITY;
  isReloading = false;
  reloadRemainingSeconds = 0;

  constructor(definition: WeaponDefinition) {
    this.definition = definition;
    this.ammoInMagazine = definition.magazineSize;
    this.reserveAmmo = definition.reserveAmmo;
  }

  canFire(nowMs: number): boolean {
    if (this.isReloading || this.ammoInMagazine <= 0) {
      return false;
    }
    const fireIntervalMs = 60_000 / this.definition.rpm;
    return nowMs - this.lastFiredAtMs >= fireIntervalMs;
  }

  consumeShot(nowMs: number): boolean {
    if (!this.canFire(nowMs)) {
      return false;
    }
    this.ammoInMagazine -= 1;
    this.lastFiredAtMs = nowMs;
    return true;
  }

  canReload(): boolean {
    return (
      !this.isReloading &&
      this.ammoInMagazine < this.definition.magazineSize &&
      this.reserveAmmo > 0
    );
  }

  startReload(): boolean {
    if (!this.canReload()) {
      return false;
    }
    this.isReloading = true;
    this.reloadRemainingSeconds = this.definition.reloadTimeSeconds;
    return true;
  }

  refill(): void {
    this.cancelReload();
    this.ammoInMagazine = this.definition.magazineSize;
    this.reserveAmmo = this.definition.reserveAmmo;
  }

  cancelReload(): void {
    this.isReloading = false;
    this.reloadRemainingSeconds = 0;
  }

  updateReload(deltaSeconds: number): boolean {
    if (!this.isReloading) {
      return false;
    }
    this.reloadRemainingSeconds -= Math.max(0, deltaSeconds);
    if (this.reloadRemainingSeconds > 0) {
      return false;
    }

    const needed = this.definition.magazineSize - this.ammoInMagazine;
    const transfer = Math.min(needed, this.reserveAmmo);
    this.ammoInMagazine += transfer;
    this.reserveAmmo -= transfer;
    this.isReloading = false;
    this.reloadRemainingSeconds = 0;
    return true;
  }

  updateVisualReloadProgressOnly(deltaSeconds: number): void {
    if (!this.isReloading) {
      return;
    }
    this.reloadRemainingSeconds = Math.max(
      0.001,
      this.reloadRemainingSeconds - Math.max(0, deltaSeconds)
    );
  }

  toSnapshot(): WeaponSnapshot {
    const duration = this.definition.reloadTimeSeconds;
    const reloadProgress =
      this.isReloading && duration > 0
        ? Math.min(1, Math.max(0, 1 - this.reloadRemainingSeconds / duration))
        : 0;

    return {
      id: this.definition.id,
      slot: this.definition.slot,
      name: this.definition.name,
      definition: this.definition,
      ammoInMagazine: this.ammoInMagazine,
      reserveAmmo: this.reserveAmmo,
      isReloading: this.isReloading,
      reloadProgress,
      isEmpty: this.ammoInMagazine === 0,
    };
  }
}

export class WeaponManager {
  private readonly instances = new Map<WeaponId, WeaponInstance>();
  private readonly slotToId = new Map<number, WeaponId>();
  private equippedId: WeaponId | null = null;

  constructor(definitions: readonly WeaponDefinition[] = WEAPON_LIST) {
    for (const def of definitions) {
      this.registerWeapon(def);
    }
  }

  registerWeapon(definition: WeaponDefinition): WeaponInstance {
    const existing = this.instances.get(definition.id);
    if (existing) {
      return existing;
    }

    const instance = new WeaponInstance(definition);
    this.instances.set(definition.id, instance);
    this.slotToId.set(definition.slot, definition.id);

    if (this.equippedId === null) {
      this.equippedId = definition.id;
    }

    return instance;
  }

  switchWeaponById(id: string): boolean {
    const weaponId = id as WeaponId;
    if (!this.instances.has(weaponId)) {
      return false;
    }
    if (this.equippedId === weaponId) {
      return false;
    }

    const current = this.getEquippedWeapon();
    if (current?.isReloading) {
      current.cancelReload();
    }

    this.equippedId = weaponId;
    return true;
  }

  switchWeaponBySlot(slot: number): boolean {
    const weaponId = this.slotToId.get(slot);
    if (!weaponId) {
      return false;
    }
    return this.switchWeaponById(weaponId);
  }

  getWeaponIdBySlot(slot: number): WeaponId | null {
    return this.slotToId.get(slot) ?? null;
  }

  applyAuthoritativeState(state: OwnerWeaponStateSnapshot): boolean {
    for (const entry of state.weapons) {
      const instance = this.instances.get(entry.weaponId);
      if (!instance) {
        continue;
      }
      instance.ammoInMagazine = entry.ammoInMagazine;
      instance.reserveAmmo = entry.reserveAmmo;
      if (entry.weaponId !== state.equippedWeaponId) {
        instance.cancelReload();
      }
    }

    const equippedChanged = this.equippedId !== state.equippedWeaponId;
    this.equippedId = state.equippedWeaponId;

    const equipped = this.getEquippedWeapon();
    if (equipped) {
      equipped.isReloading = state.isReloading;
      equipped.reloadRemainingSeconds = state.isReloading
        ? Math.max(0, state.reloadRemainingSeconds)
        : 0;
    }

    return equippedChanged;
  }

  updateReloadProgressOnly(deltaSeconds: number): void {
    const equipped = this.getEquippedWeapon();
    equipped?.updateVisualReloadProgressOnly(deltaSeconds);
  }

  tryFire(
    nowMs: number,
    fireHeld: boolean,
    fireJustPressed: boolean
  ): WeaponInstance | null {
    const equipped = this.getEquippedWeapon();
    if (!equipped) {
      return null;
    }

    const wantsToFire =
      equipped.definition.fireMode === "auto" ? fireHeld : fireJustPressed;
    if (!wantsToFire) {
      return null;
    }

    return equipped.consumeShot(nowMs) ? equipped : null;
  }

  startReload(): boolean {
    const equipped = this.getEquippedWeapon();
    return equipped ? equipped.startReload() : false;
  }

  update(deltaSeconds: number): boolean {
    const equipped = this.getEquippedWeapon();
    return equipped ? equipped.updateReload(deltaSeconds) : false;
  }

  refill(): void {
    for (const weapon of this.instances.values()) {
      weapon.refill();
    }
  }

  getEquippedWeapon(): WeaponInstance | null {
    if (this.equippedId === null) {
      return null;
    }
    return this.instances.get(this.equippedId) ?? null;
  }

  getWeaponById(id: WeaponId): WeaponInstance | undefined {
    return this.instances.get(id);
  }

  getRegisteredWeapons(): readonly WeaponInstance[] {
    return Array.from(this.instances.values());
  }

  getSnapshot(): WeaponManagerSnapshot {
    const equipped = this.getEquippedWeapon()?.toSnapshot() ?? null;
    const weapons = this.getRegisteredWeapons().map((w) => w.toSnapshot());
    return { equipped, weapons };
  }
}
