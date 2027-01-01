import { z } from "zod";

export const GAME_MODES = ["ffa", "teams"] as const;
export const GameModeSchema = z.enum(GAME_MODES);
/** Everyone for themselves, or two against two. */
export type GameMode = z.infer<typeof GameModeSchema>;

/** The host of a friends' room picks what is played. */
export const GAME_MODE_MESSAGE = "game_mode" as const;
export const GameModeRequestSchema = z.object({ mode: GameModeSchema }).strict();

export const TEAMS = [1, 2] as const;
export type Team = (typeof TEAMS)[number];
export const TEAM_MESSAGE = "team" as const;
export const TeamRequestSchema = z
  .object({ team: z.union([z.literal(1), z.literal(2)]) })
  .strict();

interface TeamMember {
  /** 0 while everyone plays for themselves. */
  readonly team: number;
}

export function areTeammates(
  a: TeamMember | null | undefined,
  b: TeamMember | null | undefined
): boolean {
  return Boolean(a?.team) && a?.team === b?.team;
}

export function countTeam(players: Iterable<TeamMember>, team: Team): number {
  let count = 0;
  for (const player of players) {
    if (player.team === team) {
      count++;
    }
  }
  return count;
}
