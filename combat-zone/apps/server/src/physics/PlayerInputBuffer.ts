import { MovementInputSchema, type MovementInput } from "@combat-zone/shared";

export const INPUT_RATE_LIMIT_BURST = 30;
export const INPUT_RATE_LIMIT_PER_SECOND = 90;

/** Longest backlog kept per player (0.5 s); older inputs are dropped. */
export const MAX_QUEUED_INPUTS = 30;

export type InputRejectionReason =
  | "rate_limited"
  | "invalid_payload"
  | "outdated_sequence";

export type HandleInputResult =
  | { readonly accepted: true; readonly sequence: number }
  | { readonly accepted: false; readonly reason: InputRejectionReason };

export interface StoredPlayerInput {
  readonly lastAcceptedSequence: number;
  readonly latestInput: MovementInput;
  readonly receivedAtMs: number;
}

interface PlayerBucket {
  tokens: number;
  lastRefillMs: number;
  lastAcceptedSequence: number | null;
  latestInput: MovementInput | null;
  receivedAtMs: number;
  readonly queue: MovementInput[];
}

export class PlayerInputBuffer {
  private readonly buckets = new Map<string, PlayerBucket>();

  handleInput(
    sessionId: string,
    payload: unknown,
    nowMs: number = Date.now()
  ): HandleInputResult {
    const bucket = this.getOrCreateBucket(sessionId, nowMs);

    if (!this.consumeRateToken(bucket, nowMs)) {
      return { accepted: false, reason: "rate_limited" };
    }

    const parsed = MovementInputSchema.safeParse(payload);
    if (!parsed.success) {
      return { accepted: false, reason: "invalid_payload" };
    }

    const input = parsed.data;
    if (
      bucket.lastAcceptedSequence !== null &&
      input.sequence <= bucket.lastAcceptedSequence
    ) {
      return { accepted: false, reason: "outdated_sequence" };
    }

    bucket.lastAcceptedSequence = input.sequence;
    bucket.latestInput = input;
    bucket.queue.push(input);
    if (bucket.queue.length > MAX_QUEUED_INPUTS) {
      bucket.queue.shift();
    }
    bucket.receivedAtMs = nowMs;

    return { accepted: true, sequence: input.sequence };
  }

  getPlayerInput(sessionId: string): StoredPlayerInput | null {
    const bucket = this.buckets.get(sessionId);
    if (
      !bucket ||
      bucket.lastAcceptedSequence === null ||
      bucket.latestInput === null
    ) {
      return null;
    }

    return {
      lastAcceptedSequence: bucket.lastAcceptedSequence,
      latestInput: bucket.latestInput,
      receivedAtMs: bucket.receivedAtMs,
    };
  }

  /** Removes and returns the oldest unprocessed input, so no press is ever skipped. */
  takeNextInput(sessionId: string): MovementInput | null {
    return this.buckets.get(sessionId)?.queue.shift() ?? null;
  }

  hasPlayer(sessionId: string): boolean {
    return this.buckets.has(sessionId);
  }

  removePlayer(sessionId: string): boolean {
    return this.buckets.delete(sessionId);
  }

  clear(): void {
    this.buckets.clear();
  }

  private getOrCreateBucket(sessionId: string, nowMs: number): PlayerBucket {
    let bucket = this.buckets.get(sessionId);
    if (!bucket) {
      bucket = {
        tokens: INPUT_RATE_LIMIT_BURST,
        lastRefillMs: nowMs,
        lastAcceptedSequence: null,
        latestInput: null,
        receivedAtMs: 0,
        queue: [],
      };
      this.buckets.set(sessionId, bucket);
    }
    return bucket;
  }

  private consumeRateToken(bucket: PlayerBucket, nowMs: number): boolean {
    const elapsedSeconds = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
    bucket.tokens = Math.min(
      INPUT_RATE_LIMIT_BURST,
      bucket.tokens + elapsedSeconds * INPUT_RATE_LIMIT_PER_SECOND
    );
    bucket.lastRefillMs = nowMs;

    if (bucket.tokens < 1) {
      return false;
    }
    bucket.tokens -= 1;
    return true;
  }
}
