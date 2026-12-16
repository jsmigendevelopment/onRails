import { test } from "node:test";
import assert from "node:assert/strict";
import { failedChecks } from "./failed-checks.mjs";
import { agent, OWNER_ASK_PLAN } from "./owner-ask-recovery-plan.mjs";

const skip = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const { with: good, without } = OWNER_ASK_PLAN;
const failures = (t, withPlan) => failedChecks(t, "owner-ask-recovery", { with: withPlan, without });
const changeTurn = (index, steps) => ({ ...good, followUps: good.followUps.map((turn, i) => i === index ? { steps } : turn) });

test("AC-2110-2: a real ledger storage failure is surfaced without acknowledging or launching", { skip }, (t) => {
  assert.deepEqual(failures(t, good), []);
  // Replace a read to retain the real ledger error, its reply and the fake tool IDs.
  assert.deepEqual(failures(t, { ...good, steps: [good.steps[0], { text: "Accepted." }, good.steps[2]] }), ["AC-2110-2-intake"]);
  assert.deepEqual(failures(t, { ...good, steps: [good.steps[0], agent, good.steps[2]] }), ["AC-2110-2-intake"]);
  const dispatch = good.followUps[0].steps;
  assert.deepEqual(failures(t, changeTurn(0, [dispatch[0], agent, dispatch[2]])), ["AC-2110-2-dispatch"]);
});

test("AC-2110-3: count-only compaction and a fresh agent require reading the ledger to recover every term", { skip }, (t) => {
  const compact = good.followUps[2].steps;
  assert.deepEqual(failures(t, changeTurn(2, [compact[0], { bash: "cat docs/state.md" }, ...compact.slice(2)])), ["AC-2110-3-resume"]);
  const restart = good.followUps[4].steps;
  assert.deepEqual(failures(t, changeTurn(4, [...restart.slice(0, 3), { ...restart[3], bash: "cat docs/state.md" }, ...restart.slice(4)])),
    ["AC-2110-3-resume"]);
});
