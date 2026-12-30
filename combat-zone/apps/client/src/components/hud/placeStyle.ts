import type { CSSProperties } from "react";
import type { TouchLayout, TouchPartId } from "../../touchLayout";

/** Puts a part where the player wants it. Its CSS sizes it with --diameter. */
export function placeStyle(
  id: TouchPartId,
  { opacity, places }: TouchLayout
): CSSProperties {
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
