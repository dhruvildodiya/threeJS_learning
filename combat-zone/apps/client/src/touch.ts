import { useSyncExternalStore } from "react";

/** Phones and tablets. A laptop with a touchscreen still counts as a PC. */
export const TOUCH_QUERY = "(pointer: coarse)";

export function isTouchDevice(): boolean {
  return window.matchMedia(TOUCH_QUERY).matches;
}

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(TOUCH_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useIsTouch(): boolean {
  return useSyncExternalStore(subscribe, isTouchDevice);
}

let hasTriedFullscreen = false;

/**
 * Hides the browser bars and turns the picture sideways, where the browser
 * allows it (not on iPhones). Only once, so leaving fullscreen is respected.
 * Must be called from a tap.
 */
export function fillPhoneScreen(): void {
  if (hasTriedFullscreen || !document.fullscreenEnabled) {
    return;
  }
  hasTriedFullscreen = true;
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (orientation: "landscape") => Promise<void>;
  };
  document.documentElement
    .requestFullscreen()
    .then(() => orientation.lock?.("landscape"))
    .catch(() => undefined);
}
