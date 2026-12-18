import { GAME_CONFIG } from "@combat-zone/game-config";
import { HealthComponent } from "../combat/HealthComponent";

export type PlayerCombatState = "ALIVE" | "DEAD" | "RESPAWNING";

export interface PlayerLifecycleSnapshot {
  readonly state: PlayerCombatState;
  readonly currentHealth: number;
  readonly maxHealth: number;
  readonly respawnRemainingSeconds: number;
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

  applyDamage(amount: number): boolean {
    if (this.isDisposed || this.state !== "ALIVE" || amount <= 0) {
      return false;
    }

    const result = this.health.applyDamage(amount);
    if (result.applied <= 0) {
      return false;
    }

    if (result.destroyed) {
      this.state = "DEAD";
      this.respawnRemainingSeconds = this.respawnDelaySeconds;
      this.callbacks.onDeath?.();
    }

    this.emitSnapshot();
    return true;
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed || this.state !== "DEAD") {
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
    this.emitSnapshot();
  }

  getSnapshot(): PlayerLifecycleSnapshot {
    return {
      state: this.state,
      currentHealth: this.health.getCurrentHealth(),
      maxHealth: this.health.maxHealth,
      respawnRemainingSeconds: this.respawnRemainingSeconds,
    };
  }

  dispose(): void {
    this.isDisposed = true;
  }

  private emitSnapshot(): void {
    if (!this.isDisposed) {
      this.callbacks.onStateChange?.(this.getSnapshot());
    }
  }
}
