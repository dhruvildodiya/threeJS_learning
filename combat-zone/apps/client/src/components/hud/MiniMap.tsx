import { MAP_HALF_SIZE, MAP_PIXELS_PER_METRE } from "../../engine/arenaMap";
import type { FireTracker, ViewPose } from "../../players/FireTracker";
import type { TouchLayout } from "../../touchLayout";
import { TEAMMATE_COLOR } from "../../players/teams";
import { placeStyle } from "./placeStyle";
import { useHudCanvas } from "./useHudCanvas";

const VISIBLE_METRES = 21;

export interface MiniMapProps {
  readonly getPose: () => ViewPose | null;
  readonly getArena: () => HTMLCanvasElement | null;
  readonly fire: FireTracker;
  /** Teammates always show. */
  readonly getTeammates: () => readonly { x: number; z: number }[];
  /** Touch screens only: where the player put the map. */
  readonly layout: TouchLayout | null;
}

/** The arena around the player, who always looks up. Enemies show by firing. */
export function MiniMap({ getPose, getArena, fire, getTeammates, layout }: MiniMapProps) {
  const canvasRef = useHudCanvas((context, size) => {
    const pose = getPose();
    const arena = getArena();
    if (!pose || !arena) {
      return;
    }
    const middle = size / 2;
    const scale = middle / VISIBLE_METRES;

    context.save();
    context.translate(middle, middle);
    context.rotate(pose.yaw);
    context.scale(scale / MAP_PIXELS_PER_METRE, scale / MAP_PIXELS_PER_METRE);
    context.drawImage(
      arena,
      -(pose.x + MAP_HALF_SIZE) * MAP_PIXELS_PER_METRE,
      -(pose.z + MAP_HALF_SIZE) * MAP_PIXELS_PER_METRE
    );
    context.restore();

    const cos = Math.cos(pose.yaw);
    const sin = Math.sin(pose.yaw);
    const dot = size * 0.034;
    context.lineWidth = dot * 0.45;
    const mark = (at: { x: number; z: number }, color: string) => {
      const dx = (at.x - pose.x) * scale;
      const dz = (at.z - pose.z) * scale;
      // Whoever is further away waits at the edge, in the right direction.
      const reach = middle - dot * 1.8;
      const pull = Math.min(1, reach / (Math.hypot(dx, dz) || 1));
      context.fillStyle = color;
      context.strokeStyle = "#ffffff";
      context.beginPath();
      context.arc(
        middle + (dx * cos - dz * sin) * pull,
        middle + (dx * sin + dz * cos) * pull,
        dot,
        0,
        Math.PI * 2
      );
      context.fill();
      context.stroke();
    };
    for (const teammate of getTeammates()) {
      mark(teammate, TEAMMATE_COLOR);
    }
    for (const shooter of fire.getShooters(performance.now())) {
      context.globalAlpha = shooter.strength;
      mark(shooter, "#ff3b30");
    }
    context.globalAlpha = 1;

    const arrow = size * 0.062;
    context.beginPath();
    context.moveTo(middle, middle - arrow);
    context.lineTo(middle + arrow * 0.75, middle + arrow * 0.8);
    context.lineTo(middle, middle + arrow * 0.35);
    context.lineTo(middle - arrow * 0.75, middle + arrow * 0.8);
    context.closePath();
    context.lineWidth = 3;
    context.lineJoin = "round";
    context.strokeStyle = "#04070f";
    context.stroke();
    context.fillStyle = "#ffffff";
    context.fill();
  });

  return (
    <canvas
      ref={canvasRef}
      className="mini-map"
      style={layout ? placeStyle("map", layout) : undefined}
      aria-label="Mini-map"
    />
  );
}
