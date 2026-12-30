import type { ComponentProps, CSSProperties, ReactNode } from "react";
import {
  TOUCH_BUTTONS,
  type TouchButtonId,
  type TouchLayout,
} from "../../touchLayout";

const FIRE_ICON = (
  <path d="M12 3c2.4 2.2 3.4 4.8 3.4 8v7H8.6v-7c0-3.2 1-5.8 3.4-8zM8.6 21h6.8" />
);

const ICONS: Readonly<Record<TouchButtonId, ReactNode>> = {
  fire: FIRE_ICON,
  "fire-left": FIRE_ICON,
  aim: (
    <>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
    </>
  ),
  jump: <path d="M5 12l7-7 7 7M5 19l7-7 7 7" />,
  crouch: <path d="M5 5l7 7 7-7M5 19h14" />,
  reload: <path d="M19 12a7 7 0 1 1-2.2-5.1M19 3v5h-5" />,
  score: <path d="M5 7h14M5 12h14M5 17h14" />,
  pause: <path d="M8 5v14M16 5v14" />,
};

export interface TouchButtonProps extends ComponentProps<"button"> {
  readonly id: TouchButtonId;
  readonly layout: TouchLayout;
}

/** One on-screen button where the player put it; the game and editor share it. */
export function TouchButton({
  id,
  layout,
  className = "",
  ...props
}: TouchButtonProps) {
  return (
    <button
      type="button"
      aria-label={TOUCH_BUTTONS[id]}
      {...props}
      className={`touch-button touch-${id} ${className}`}
      style={buttonStyle(id, layout)}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="square"
        aria-hidden="true"
      >
        {ICONS[id]}
      </svg>
    </button>
  );
}

function buttonStyle(id: TouchButtonId, { opacity, places }: TouchLayout) {
  const place = places[id];
  const inside = (share: number) =>
    `clamp(var(--diameter) / 2, ${share * 100}%, 100% - var(--diameter) / 2)`;
  return {
    "--touch-opacity": opacity,
    ...(place && {
      "--scale": place.scale,
      left: inside(place.x),
      top: inside(place.y),
      right: "auto",
      bottom: "auto",
      translate: "-50% -50%",
    }),
  } as CSSProperties;
}
