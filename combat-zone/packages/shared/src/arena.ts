import { z } from "zod";

/** The same ids as ARENAS in game-config, which has the details. */
export const ArenaIdSchema = z.enum(["neon_outpost", "freight_depot"]);
/** Everyone in a room plays in the same one. */
export type ArenaIdContract = z.infer<typeof ArenaIdSchema>;

/** The host of a friends' room picks where it is played. */
export const ARENA_MESSAGE = "arena" as const;
export const ArenaRequestSchema = z.object({ arena: ArenaIdSchema }).strict();
