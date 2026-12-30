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

let isFullscreenDeclined = false;

/** Turning fullscreen off in the settings keeps it off until turned on again. */
export function setFullscreenDeclined(isDeclined: boolean): void {
  isFullscreenDeclined = isDeclined;
}

/**
 * Hides the browser bars and turns the picture sideways, where the browser
 * allows it (not on iPhones). Phones drop out of fullscreen for calls, other
 * apps and swipes, so every start of play asks again. Must be called from a tap.
 */
export function fillPhoneScreen(): void {
  if (isFullscreenDeclined || !document.fullscreenEnabled) {
    return;
  }
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (orientation: "landscape") => Promise<void>;
  };
  const filled = document.fullscreenElement
    ? Promise.resolve()
    : document.documentElement.requestFullscreen();
  filled
    .then(() => orientation.lock?.("landscape"))
    .catch(() => undefined);
}
