import type { CSSProperties } from "react";
import type { TouchLayout, TouchPartId } from "../../touchLayout";

/**
 * Puts a part where the player wants it. Its CSS sizes it with --diameter, and
 * with --tall if it is not as high as it is wide.
 */
export function placeStyle(
  id: TouchPartId,
  { places, opacities }: TouchLayout
): CSSProperties {
  const place = places[id];
  const inside = (share: number, size: string) =>
    `clamp(${size} / 2, ${share * 100}%, 100% - ${size} / 2)`;
  return {
    "--touch-opacity": opacities[id] ?? 1,
    ...(place && {
      "--scale": place.scale,
      left: inside(place.x, "var(--diameter)"),
      top: inside(place.y, "var(--tall, var(--diameter))"),
      right: "auto",
      bottom: "auto",
      translate: "-50% -50%",
    }),
  } as CSSProperties;
}
