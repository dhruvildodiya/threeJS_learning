import { GAME_CONFIG } from "@combat-zone/game-config";
import { areTeammates, type GameMode, type RoomSummary } from "@combat-zone/shared";

/** The same green on the character, the map and in the HUD. */
export const TEAMMATE_COLOR = "#4ade80";

export const MODE_NAMES: Readonly<Record<GameMode, string>> = {
  ffa: "Free for all",
  teams: "2v2 teams",
};

export function describeGoal(mode: GameMode): string {
  return mode === "teams"
    ? `First team to ${GAME_CONFIG.teamScoreLimit} kills`
    : `First to ${GAME_CONFIG.matchScoreLimit} kills`;
}

interface Side<T> {
  readonly title: string;
  readonly score: number;
  readonly members: readonly T[];
}

/** Your team first, then the opponents. */
export function splitTeams<T extends { readonly team?: number }>(
  members: readonly T[],
  teamScores: readonly [number, number],
  localTeam: number
): readonly [Side<T>, Side<T>] {
  const own = localTeam === 2 ? 2 : 1;
  const other = own === 1 ? 2 : 1;
  const side = (title: string, team: 1 | 2): Side<T> => ({
    title,
    score: teamScores[team - 1],
    members: members.filter((member) => member.team === team),
  });
  return [side("Your team", own), side("Opponents", other)];
}

/** The players of the room, with your own team first in a team match. */
export function lineUp(room: RoomSummary): RoomSummary["players"] {
  if (room.mode !== "teams") {
    return room.players;
  }
  return [...room.players].sort(
    (a, b) =>
      Number(areTeammates(b, room.localPlayer)) -
      Number(areTeammates(a, room.localPlayer))
  );
}
