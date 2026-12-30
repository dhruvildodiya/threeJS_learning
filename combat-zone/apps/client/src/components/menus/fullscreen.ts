import { useEffect, useState } from "react";
import { fillPhoneScreen, isTouchDevice, setFullscreenDeclined } from "../../touch";

/** Chromium only: lets a page in fullscreen receive Esc itself. */
interface KeyboardLock {
  lock(codes: readonly string[]): Promise<void>;
  unlock(): void;
}

function keyboardLock(): KeyboardLock | undefined {
  return (navigator as Navigator & { keyboard?: Partial<KeyboardLock> })
    .keyboard?.lock
    ? (navigator as Navigator & { keyboard: KeyboardLock }).keyboard
    : undefined;
}

export function toggleFullscreen(): void {
  if (isTouchDevice()) {
    setFullscreenDeclined(document.fullscreenElement !== null);
    if (!document.fullscreenElement) {
      fillPhoneScreen();
      return;
    }
  }
  const change = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  change.catch(() => undefined);
}

export function useIsFullscreen(): boolean {
  const [isFullscreen, setIsFullscreen] = useState(
    () => document.fullscreenElement !== null
  );
  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return isFullscreen;
}

/** Esc opens the pause menu without also leaving fullscreen, where possible. */
export function useEscapeInFullscreen(): void {
  useEffect(() => {
    const handleChange = () => {
      if (document.fullscreenElement) {
        keyboardLock()
          ?.lock(["Escape"])
          .catch(() => undefined);
      } else {
        keyboardLock()?.unlock();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Escape" && document.fullscreenElement) {
        document.exitPointerLock();
      }
    };
    document.addEventListener("fullscreenchange", handleChange);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", handleChange);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);
}
