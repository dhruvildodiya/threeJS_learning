import { z } from "zod";

export const MATCH_STATES = [
  "WAITING",
  "COUNTDOWN",
  "IN_PROGRESS",
  "FINISHED",
] as const;

export const MatchStateSchema = z.enum(MATCH_STATES);

export type MatchState = z.infer<typeof MatchStateSchema>;

export const PLAYER_READY_MESSAGE = "player_ready" as const;

export const PlayerReadyRequestSchema = z
  .object({
    isReady: z.boolean(),
  })
  .strict();

export type PlayerReadyRequest = z.infer<typeof PlayerReadyRequestSchema>;

export const REMATCH_VOTE_MESSAGE = "rematch_vote" as const;

export const RematchVoteRequestSchema = z
  .object({
    vote: z.boolean(),
  })
  .strict();

export type RematchVoteRequest = z.infer<typeof RematchVoteRequestSchema>;

export const ALLOWED_MATCH_TRANSITIONS: Readonly<
  Record<MatchState, readonly MatchState[]>
> = {
  WAITING: ["COUNTDOWN"],
  COUNTDOWN: ["IN_PROGRESS", "WAITING"],
  IN_PROGRESS: ["FINISHED"],
  FINISHED: ["WAITING"],
} as const;

export const MATCH_END_REASONS = [
  "TIME_LIMIT",
  "SCORE_LIMIT",
  "OPPONENTS_LEFT",
] as const;
export const MatchEndReasonSchema = z.enum(MATCH_END_REASONS);
export type MatchEndReason = z.infer<typeof MatchEndReasonSchema>;

export const MATCH_OUTCOMES = ["WINNER", "DRAW"] as const;
export const MatchOutcomeSchema = z.enum(MATCH_OUTCOMES);
export type MatchOutcome = z.infer<typeof MatchOutcomeSchema>;

export const MatchResultPlayerStatSchema = z
  .object({
    sessionId: z.string(),
    name: z.string().optional(),
    kills: z.number().int().min(0),
    deaths: z.number().int().min(0),
    score: z.number().int().min(0),
    /** Only in team matches. */
    team: z.number().int().optional(),
  })
  .strict()
  .readonly();

export type MatchResultPlayerStat = z.infer<typeof MatchResultPlayerStatSchema>;

export const MatchResultSchema = z
  .object({
    endReason: MatchEndReasonSchema,
    outcome: MatchOutcomeSchema,
    winnerIds: z.array(z.string()).readonly(),
    players: z.array(MatchResultPlayerStatSchema).readonly(),
    /** Only in team matches: kills of team 1 and team 2. */
    teamScores: z.tuple([z.number(), z.number()]).readonly().optional(),
  })
  .strict()
  .readonly();

export type MatchResult = z.infer<typeof MatchResultSchema>;
