import { WEAPONS } from "@combat-zone/game-config";
import type {
  PlayerEliminatedEvent,
  PlayerStateSnapshot,
  WeaponIdContract,
} from "@combat-zone/shared";

export const KILL_FEED_MAX_ENTRIES = 5;
export const KILL_FEED_TTL_MS = 5000;

export interface KillFeedEntry {
  readonly id: string;
  readonly attackerSessionId: string;
  readonly eliminatedSessionId: string;
  readonly weaponId: WeaponIdContract;
  readonly weaponName: string;
  readonly shotSequence: number;
  readonly isHeadshot: boolean;
  readonly createdAtMs: number;
}

export function formatPlayerName(sessionId: string | null | undefined): string {
  const trimmed = sessionId?.trim();
  if (!trimmed) {
    return "Unknown";
  }
  return trimmed;
}

export function formatWeaponName(weaponId: WeaponIdContract): string {
  const def = WEAPONS[weaponId];
  return def ? def.name : weaponId;
}

export function sortScoreboardPlayers(
  players: readonly PlayerStateSnapshot[]
): PlayerStateSnapshot[] {
  return [...players].sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.kills !== a.kills) {
      return b.kills - a.kills;
    }
    if (a.deaths !== b.deaths) {
      return a.deaths - b.deaths;
    }
    if (a.joinedAt !== b.joinedAt) {
      return a.joinedAt - b.joinedAt;
    }
    return a.sessionId.localeCompare(b.sessionId);
  });
}

/** Equal kills share a rank. */
export function rankScoreboardPlayers(
  players: readonly PlayerStateSnapshot[]
): { player: PlayerStateSnapshot; rank: number }[] {
  const sorted = sortScoreboardPlayers(players);
  return sorted.map((player) => ({
    player,
    rank: sorted.findIndex((other) => other.score === player.score) + 1,
  }));
}

export function pruneKillFeedEntries(
  entries: readonly KillFeedEntry[],
  nowMs: number
): KillFeedEntry[] {
  const next = entries.filter(
    (entry) => nowMs - entry.createdAtMs < KILL_FEED_TTL_MS
  );
  return next.length === entries.length ? (entries as KillFeedEntry[]) : next;
}

export function addKillFeedEntry(
  entries: readonly KillFeedEntry[],
  event: PlayerEliminatedEvent,
  nowMs: number
): KillFeedEntry[] {
  const active = entries.filter(
    (entry) => nowMs - entry.createdAtMs < KILL_FEED_TTL_MS
  );

  const isDuplicate = active.some(
    (entry) =>
      entry.attackerSessionId === event.attackerSessionId &&
      entry.eliminatedSessionId === event.eliminatedSessionId &&
      entry.shotSequence === event.shotSequence
  );
  if (isDuplicate) {
    return active.length === entries.length
      ? (entries as KillFeedEntry[])
      : active;
  }

  const nextEntry: KillFeedEntry = {
    id: `${event.attackerSessionId}:${event.eliminatedSessionId}:${event.shotSequence}:${nowMs}`,
    attackerSessionId: event.attackerSessionId,
    eliminatedSessionId: event.eliminatedSessionId,
    weaponId: event.weaponId,
    weaponName: formatWeaponName(event.weaponId),
    shotSequence: event.shotSequence,
    isHeadshot: event.isHeadshot ?? false,
    createdAtMs: nowMs,
  };

  return [nextEntry, ...active].slice(0, KILL_FEED_MAX_ENTRIES);
}
