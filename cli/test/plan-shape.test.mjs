import test from "node:test";
import assert from "node:assert/strict";
import { checkPlan } from "../../.agents/skills/pyramid/scripts/check-plan.mjs";
import { checkPlan as passes } from "../../.agents/skills/issues/scripts/plan-passes.mjs";

const draft = `| Slice | Role |
|---|---|
| Watch a video | core |

| ID | Must-have | Covered by |
|---|---|---|
| M1 | Watch a video | pass 1 |

| Pass | Milestone | Outcome | First issue | Status | Slices |
|---|---|---|---|---|---|
| 1 | Play a clip | When this is done, Jay can play a clip | | building | all |
| 2 | Buy access | When this is done, Jay can buy access | Tracer bullet: Unlock a clip | outline | Buy access |

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 1 | Tracer bullet: Play a clip | Watch a video | Open a clip and hear it | 2 | 60 lines | |`;

test("pyramid checks each pass and compares the original MVP goal IDs", () => {
  assert.deepEqual(checkPlan(draft).errors, []);
  for (const bad of [draft.replace("Tracer bullet: Play", "Play"), draft.replace("Unlock a clip", "Admin"),
    draft.replace("Tracer bullet: Unlock a clip", ""), draft.replace("2 | Buy access", "1 | Buy access"),
    draft.replace("Jay can buy access", ""), draft.replaceAll("Watch a video", "Studio")])
    assert.ok(checkPlan(bad).errors.length, bad);
  assert.match(checkPlan(draft, { sourceGoals: ["M1", "M2"] }).errors.join(" "), /M2/);
});

test("task checks run at the milestone pass, including a missing goal and an empty release", () => {
  const plan = { context: { existing: [] }, goals: ["watch", "share"],
    milestones: [{ order: 1, title: "Play a clip", outcome: "When this is done, Jay can watch", goals: ["watch"] },
      { order: 2, title: "Share a clip", outcome: "When this is done, Jay can send a clip", goals: [] }],
    tasks: [{ id: "A", title: "Studio", what: "Play", checks: ["Play one"], files: ["app"], blockedBy: [],
      priority: "p0", milestone: 1, size: 20, complexity: 1 }] };
  const errors = passes(plan, 4).errors.join(" ");
  for (const word of ["first", "action", "share", "empty"]) assert.ok(errors.includes(word), errors);
});

test("both planning reports return missing user testing to the planner", () => {
  const r = checkPlan(draft);
  assert.deepEqual(r.errors, []);
  for (const result of [r, passes({tasks: []}, 4)]) {
    assert.ok(result.returnToCTO.some(w => w.includes("Test as a user")));
  }
});
