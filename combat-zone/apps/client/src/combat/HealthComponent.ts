export interface DamageResult {
  readonly applied: number;
  readonly destroyed: boolean;
  readonly currentHealth: number;
  readonly maxHealth: number;
}

export class HealthComponent {
  readonly maxHealth: number;
  private currentHealth: number;

  constructor(maxHealth: number) {
    this.maxHealth = Math.max(1, maxHealth);
    this.currentHealth = this.maxHealth;
  }

  getCurrentHealth(): number {
    return this.currentHealth;
  }

  getHealthRatio(): number {
    return this.currentHealth / this.maxHealth;
  }

  isDead(): boolean {
    return this.currentHealth <= 0;
  }

  applyDamage(amount: number): DamageResult {
    if (amount <= 0 || this.isDead()) {
      return {
        applied: 0,
        destroyed: false,
        currentHealth: this.currentHealth,
        maxHealth: this.maxHealth,
      };
    }

    const previous = this.currentHealth;
    this.currentHealth = Math.max(0, this.currentHealth - amount);
    const applied = previous - this.currentHealth;

    return {
      applied,
      destroyed: this.currentHealth === 0,
      currentHealth: this.currentHealth,
      maxHealth: this.maxHealth,
    };
  }

  heal(amount: number): void {
    if (!this.isDead()) {
      this.currentHealth = Math.min(this.maxHealth, this.currentHealth + amount);
    }
  }

  reset(): void {
    this.currentHealth = this.maxHealth;
  }
}
