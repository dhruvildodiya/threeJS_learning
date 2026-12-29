export const PLAYER_NAME_MAX_LENGTH = 16;

/** Keeps letters, digits, spaces and _ - . only. Returns "" when nothing usable is left. */
export function sanitizePlayerName(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const cleaned = value
    .slice(0, 64)
    .replace(/[^\p{L}\p{N} _.-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(cleaned).slice(0, PLAYER_NAME_MAX_LENGTH).join("").trim();
}
