import { computeDamageIndicatorAngle } from "../../players/combatEventUtils";
import type { FireTracker, ViewPose } from "../../players/FireTracker";
import { useHudCanvas } from "./useHudCanvas";

const UP = -Math.PI / 2;
/** Damage that draws the biggest mark. */
const HEAVY_DAMAGE = 60;

export interface FireMarksProps {
  readonly getPose: () => ViewPose | null;
  readonly fire: FireTracker;
}

/**
 * Marks around the crosshair that point at whoever is shooting at the player:
 * red for hits, thin and yellow for bullets that just missed.
 */
export function FireMarks({ getPose, fire }: FireMarksProps) {
  const canvasRef = useHudCanvas((context, size) => {
    const pose = getPose();
    if (!pose) {
      return;
    }
    const middle = size / 2;
    const radius = middle * 0.94;
    for (const mark of fire.getIncoming(performance.now())) {
      const angle =
        (computeDamageIndicatorAngle(mark.x, mark.z, pose.x, pose.z, pose.yaw) *
          Math.PI) /
        180;
      const isHit = mark.damage > 0;
      const weight = Math.min(1, mark.damage / HEAVY_DAMAGE);
      const halfWidth = isHit ? 0.5 + weight * 0.2 : 0.3;
      const depth = middle * (isHit ? 0.08 + weight * 0.07 : 0.045);

      context.save();
      context.translate(middle, middle);
      context.rotate(angle);
      context.globalAlpha = mark.strength;
      // A crescent: thick in the middle and pointed at both ends.
      context.beginPath();
      context.arc(0, 0, radius, UP - halfWidth, UP + halfWidth);
      context.quadraticCurveTo(
        0,
        -2 * (radius - depth) + radius * Math.cos(halfWidth),
        radius * Math.cos(UP - halfWidth),
        radius * Math.sin(UP - halfWidth)
      );
      context.closePath();
      context.lineWidth = isHit ? 4 : 2.5;
      context.lineJoin = "round";
      context.strokeStyle = "rgba(4, 7, 15, 0.6)";
      context.stroke();
      context.fillStyle = isHit ? "#ff3b30" : "#ffd23d";
      context.fill();
      context.restore();
    }
  });

  return <canvas ref={canvasRef} className="fire-marks" aria-hidden="true" />;
}
