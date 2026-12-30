import type { CSSProperties } from "react";
import { CROSSHAIR_COLORS, type CrosshairSettings } from "../../settings";

export interface CrosshairProps {
  readonly look: CrosshairSettings;
  readonly state?: "hit" | "kill" | "ads" | "scoped" | null;
}

export function Crosshair({ look, state }: CrosshairProps) {
  return (
    <div
      className={`crosshair crosshair-${look.shape}${state ? ` crosshair-${state}` : ""}`}
      style={
        {
          "--crosshair-color": CROSSHAIR_COLORS[look.color],
          "--length": `${look.size}px`,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      <i /><i /><i /><i />
    </div>
  );
}
