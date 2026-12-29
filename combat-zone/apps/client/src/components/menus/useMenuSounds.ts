import { useEffect } from "react";
import type { MenuSound } from "../../audio/menuSounds";

const SLIDE_INTERVAL_MS = 45;

function soundOf(button: Element): MenuSound {
  if (button.matches(".menu-primary, .take-control")) {
    return "confirm";
  }
  return button.matches("[data-back]") ? "back" : "press";
}

/** Gives every button and slider in the app a sound, present and future. */
export function useMenuSounds(play: (sound: MenuSound) => void): void {
  useEffect(() => {
    let hovered: Element | null = null;
    let lastSlideAtMs = 0;
    const buttonAt = (event: Event) =>
      event.target instanceof Element
        ? event.target.closest("button:enabled")
        : null;

    const handleOver = (event: PointerEvent) => {
      const button = buttonAt(event);
      // Browsers stay silent until the first click or key press.
      if (
        button &&
        button !== hovered &&
        event.pointerType === "mouse" &&
        navigator.userActivation?.hasBeenActive !== false
      ) {
        play("hover");
      }
      hovered = button;
    };
    const handleClick = (event: MouseEvent) => {
      const button = buttonAt(event);
      if (button && !button.matches(".touch-button")) {
        play(soundOf(button));
      }
    };
    const handleInput = (event: Event) => {
      const now = performance.now();
      if (
        event.target instanceof HTMLInputElement &&
        event.target.type === "range" &&
        now - lastSlideAtMs > SLIDE_INTERVAL_MS
      ) {
        lastSlideAtMs = now;
        play("slide");
      }
    };

    document.addEventListener("pointerover", handleOver);
    // Capture: React may remove the button before the event gets up here.
    document.addEventListener("click", handleClick, true);
    document.addEventListener("input", handleInput);
    return () => {
      document.removeEventListener("pointerover", handleOver);
      document.removeEventListener("click", handleClick, true);
      document.removeEventListener("input", handleInput);
    };
  }, [play]);
}
