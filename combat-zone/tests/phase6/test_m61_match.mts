import assert from "node:assert/strict";
import { MatchStateSchema } from "../../packages/shared/dist/index.js";
import { MatchManager } from "../../apps/server/dist/match/MatchManager.js";

// 1. Schema validation
assert.equal(MatchStateSchema.safeParse("WAITING").success, true);
assert.equal(MatchStateSchema.safeParse("COUNTDOWN").success, true);
assert.equal(MatchStateSchema.safeParse("IN_PROGRESS").success, true);
assert.equal(MatchStateSchema.safeParse("FINISHED").success, true);
assert.equal(MatchStateSchema.safeParse("INVALID").success, false);

const mm = new MatchManager();
assert.equal(mm.getState(), "WAITING");

// 2. Invalid & duplicate transitions from WAITING
assert.equal(mm.transitionTo("WAITING").ok, false);
assert.equal(mm.transitionTo("WAITING").reason, "duplicate_transition");
assert.equal(mm.transitionTo("IN_PROGRESS").ok, false);
assert.equal(mm.transitionTo("IN_PROGRESS").reason, "invalid_transition");
assert.equal(mm.transitionTo("FINISHED").ok, false);
assert.equal(mm.canTransitionTo("COUNTDOWN"), true);
assert.equal(mm.canTransitionTo("IN_PROGRESS"), false);

// 3. Valid lifecycle: WAITING -> COUNTDOWN -> WAITING (abort)
let res = mm.transitionTo("COUNTDOWN");
assert.equal(res.ok, true);
assert.equal(mm.getState(), "COUNTDOWN");
assert.equal(mm.transitionTo("COUNTDOWN").reason, "duplicate_transition");
assert.equal(mm.transitionTo("FINISHED").reason, "invalid_transition");

res = mm.transitionTo("WAITING");
assert.equal(res.ok, true);
assert.equal(mm.getState(), "WAITING");

// 4. Full valid lifecycle: WAITING -> COUNTDOWN -> IN_PROGRESS -> FINISHED -> WAITING
assert.equal(mm.transitionTo("COUNTDOWN").ok, true);
assert.equal(mm.transitionTo("IN_PROGRESS").ok, true);
assert.equal(mm.transitionTo("IN_PROGRESS").reason, "duplicate_transition");
assert.equal(mm.transitionTo("WAITING").reason, "invalid_transition");
assert.equal(mm.transitionTo("COUNTDOWN").reason, "invalid_transition");

assert.equal(mm.transitionTo("FINISHED").ok, true);
assert.equal(mm.transitionTo("FINISHED").reason, "duplicate_transition");
assert.equal(mm.transitionTo("IN_PROGRESS").reason, "invalid_transition");
assert.equal(mm.transitionTo("COUNTDOWN").reason, "invalid_transition");

assert.equal(mm.transitionTo("WAITING").ok, true);

// 5. Room disposal cleanup via reset()
assert.equal(mm.transitionTo("COUNTDOWN").ok, true);
assert.equal(mm.transitionTo("IN_PROGRESS").ok, true);
mm.reset();
assert.equal(mm.getState(), "WAITING");

console.log("ALL M6.1 MATCH LIFECYCLE TESTS PASSED");
