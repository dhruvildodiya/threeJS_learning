import type { MovementInput } from "@combat-zone/shared";

export const MAX_PENDING_INPUTS = 180;

export class PendingInputBuffer {
  private readonly maxSize: number;
  private inputs: MovementInput[] = [];

  constructor(maxSize: number = MAX_PENDING_INPUTS) {
    this.maxSize = Math.max(1, maxSize);
  }

  push(input: MovementInput): void {
    const last = this.inputs[this.inputs.length - 1];
    if (last && input.sequence <= last.sequence) {
      return;
    }

    this.inputs.push(input);
    if (this.inputs.length > this.maxSize) {
      this.inputs.splice(0, this.inputs.length - this.maxSize);
    }
  }

  /**
   * Discards all buffered inputs with sequence <= acknowledgedSequence.
   * Returns the `jump` state of the highest discarded input, or null if none were discarded.
   */
  acknowledgeUpTo(acknowledgedSequence: number): boolean | null {
    if (acknowledgedSequence < 0 || this.inputs.length === 0) {
      return null;
    }

    let removeCount = 0;
    let lastDiscardedJump: boolean | null = null;

    while (
      removeCount < this.inputs.length &&
      this.inputs[removeCount].sequence <= acknowledgedSequence
    ) {
      lastDiscardedJump = this.inputs[removeCount].jump;
      removeCount++;
    }

    if (removeCount > 0) {
      this.inputs.splice(0, removeCount);
    }

    return lastDiscardedJump;
  }

  getPendingInputs(): readonly MovementInput[] {
    return this.inputs;
  }

  getCount(): number {
    return this.inputs.length;
  }

  getLatestSequence(): number | null {
    const last = this.inputs[this.inputs.length - 1];
    return last ? last.sequence : null;
  }

  clear(): void {
    this.inputs = [];
  }
}
