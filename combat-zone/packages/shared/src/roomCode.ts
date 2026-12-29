/** Characters a player can choose from. */
export const CHARACTER_COUNT = 4;

export const ROOM_CODE_LENGTH = 5;

/** No 0/O, 1/I or L, so a code survives being read out loud. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function createRoomCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ALPHABET[Math.floor(random() * ALPHABET.length)];
  }
  return code;
}

/** Accepts a typed code or a whole pasted invite link. */
export function parseRoomCode(input: string): string {
  const fromLink = /[?&]room=([^&#\s]+)/i.exec(input);
  return (fromLink?.[1] ?? input).replace(/[^a-z0-9]/gi, "").toUpperCase();
}
