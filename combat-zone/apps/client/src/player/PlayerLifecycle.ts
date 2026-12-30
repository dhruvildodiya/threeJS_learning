import { COMBAT_CONFIG, GAME_CONFIG } from "@combat-zone/game-config";
import { HealthComponent } from "../combat/HealthComponent";

export type PlayerCombatState = "ALIVE" | "DEAD" | "RESPAWNING";

export interface PlayerLifecycleSnapshot {
  readonly state: PlayerCombatState;
  readonly currentHealth: number;
  readonly maxHealth: number;
  readonly respawnRemainingSeconds: number;
  readonly isProtected: boolean;
}

export interface PlayerLifecycleCallbacks {
  onStateChange?: (snapshot: PlayerLifecycleSnapshot) => void;
  onDeath?: () => void;
  onRespawn?: () => void;
}

export class PlayerLifecycle {
  private readonly health: HealthComponent;
  private readonly respawnDelaySeconds: number;
  private readonly callbacks: PlayerLifecycleCallbacks;

  private state: PlayerCombatState = "ALIVE";
  private respawnRemainingSeconds = 0;
  private protectedSeconds = 0;
  private secondsSinceDamage = 0;
  private healCarry = 0;
  private isDisposed = false;

  constructor(
    callbacks: PlayerLifecycleCallbacks = {},
    maxHealth: number = GAME_CONFIG.startingHealth,
    respawnDelaySeconds: number = GAME_CONFIG.respawnDelaySeconds
  ) {
    this.health = new HealthComponent(maxHealth);
    this.respawnDelaySeconds = respawnDelaySeconds;
    this.callbacks = callbacks;
  }

  getState(): PlayerCombatState {
    return this.state;
  }

  isAlive(): boolean {
    return this.state === "ALIVE";
  }

  isProtected(): boolean {
    return this.protectedSeconds > 0;
  }

  /** Protection ends the moment a player attacks. */
  endProtection(): void {
    if (this.protectedSeconds > 0) {
      this.protectedSeconds = 0;
      this.emitSnapshot();
    }
  }

  /** A fresh start, also for someone waiting to respawn. */
  restart(): void {
    if (this.state === "DEAD") {
      this.respawnRemainingSeconds = 0;
      this.update(0);
      return;
    }
    this.health.reset();
    this.protectedSeconds = COMBAT_CONFIG.spawnProtectionSeconds;
    this.emitSnapshot();
  }

  /** Returns how much health it cost. */
  applyDamage(amount: number): number {
    if (
      this.isDisposed ||
      this.state !== "ALIVE" ||
      this.isProtected() ||
      amount <= 0
    ) {
      return 0;
    }

    const result = this.health.applyDamage(amount);
    if (result.applied <= 0) {
      return 0;
    }
    this.secondsSinceDamage = 0;
    this.healCarry = 0;

    if (result.destroyed) {
      this.state = "DEAD";
      this.respawnRemainingSeconds = this.respawnDelaySeconds;
      this.callbacks.onDeath?.();
    }

    this.emitSnapshot();
    return result.applied;
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }
    if (this.state === "ALIVE") {
      this.recover(Math.max(0, deltaSeconds));
      return;
    }

    this.respawnRemainingSeconds = Math.max(
      0,
      this.respawnRemainingSeconds - Math.max(0, deltaSeconds)
    );

    if (this.respawnRemainingSeconds > 0) {
      this.emitSnapshot();
      return;
    }

    this.state = "RESPAWNING";
    this.emitSnapshot();

    this.health.reset();
    this.callbacks.onRespawn?.();
    this.state = "ALIVE";
    this.respawnRemainingSeconds = 0;
    this.protectedSeconds = COMBAT_CONFIG.spawnProtectionSeconds;
    this.emitSnapshot();
  }

  getSnapshot(): PlayerLifecycleSnapshot {
    return {
      state: this.state,
      currentHealth: this.health.getCurrentHealth(),
      maxHealth: this.health.maxHealth,
      respawnRemainingSeconds: this.respawnRemainingSeconds,
      isProtected: this.isProtected(),
    };
  }

  dispose(): void {
    this.isDisposed = true;
  }

  /** The same rules as in a match: protected at first, healing out of a fight. */
  private recover(deltaSeconds: number): void {
    if (this.protectedSeconds > 0) {
      this.protectedSeconds = Math.max(0, this.protectedSeconds - deltaSeconds);
      if (this.protectedSeconds === 0) {
        this.emitSnapshot();
      }
    }
    if (this.health.getHealthRatio() >= 1) {
      return;
    }
    this.secondsSinceDamage += deltaSeconds;
    if (this.secondsSinceDamage < COMBAT_CONFIG.regenDelaySeconds) {
      return;
    }
    this.healCarry += COMBAT_CONFIG.regenPerSecond * deltaSeconds;
    const whole = Math.floor(this.healCarry);
    if (whole > 0) {
      this.healCarry -= whole;
      this.health.heal(whole);
      this.emitSnapshot();
    }
  }

  private emitSnapshot(): void {
    if (!this.isDisposed) {
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
  }
}
