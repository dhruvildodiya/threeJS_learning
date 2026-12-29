import { parseRoomCode } from "@combat-zone/shared";

export function inviteLinkFor(code: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("room", code);
  return url.toString();
}

/** The room code in the address bar, if an invite link was opened. */
export function readInvite(): string | null {
  const code = new URLSearchParams(window.location.search).get("room");
  return code ? parseRoomCode(code) || null : null;
}

/** Keeps the address shareable, and a refresh able to rejoin. */
export function showRoomInAddress(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set("room", code);
  } else {
    url.searchParams.delete("room");
  }
  window.history.replaceState(null, "", url);
}
