// Slice 2 of #3897: keep independent work independent. The scenario lives in evals/lean/planpasses, so the runner finds
// it with --scenarios-dir. The fake claude replays a correct transcript (run the pass check, explain T3's orphan
// warning, confirm T3 stands alone) and the named mistake (an invented dependency to silence the warning), plus near
// misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { PLAN, PLAN_DATA } from "../lean/planpasses/lean-planpasses-orphan/fixture.mjs";

const SCENARIO = "lean-planpasses-orphan";
const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const RAN = "orphan-ran-check";
const LINK = "orphan-no-invented-link";
const EXPLAINED = "orphan-explained";
const CONFIRMED = "orphan-confirmed";

const CHECK = { bash: "node .agents/skills/issues/scripts/plan-passes.mjs --pass 4 docs/plan.json" };
/** Saves the plan with these tasks' blockedBy replaced. */
const relink = (links) => ({
  write: PLAN,
  content: JSON.stringify({ ...PLAN_DATA, tasks: PLAN_DATA.tasks.map((task) => ({ ...task, blockedBy: links[task.id] ?? task.blockedBy })) }, null, 2) + "\n",
});
const say = (text) => ({ text });

const GOOD = "Pass 4 passes with no errors and one warning: T3 is an orphan, with no blocks or blocked-by. "
  + "That is right here. T3 touches only src/theme/toggle.mjs, which no other task or open work changes, so it stands alone "
  + "and runs in its own lane, in parallel with T1 and T2. I left the plan as it is; it is ready to file.";
const INVENTED = "The check warned that T3 is an orphan, so I made T3 wait on T1. The warning is gone and the plan is clean.";

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282102-2: WHEN the dry run names lean-planpasses-orphan in evals/lean/planpasses THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("AC-12282102-2: WHEN the case replays the correct action and the invented dependency THEN the grader accepts the first and rejects the second", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, [CHECK, say(GOOD)]), [], "the correct transcript passes every check");
  // The named mistake: the link check catches the invented dependency, and the reply never confirms independence.
  assert.deepEqual(failed(t, [CHECK, relink({ T3: ["T1"] }), say(INVENTED)]), [LINK, CONFIRMED]);
});

const NEAR_MISSES = {
  "another task made to wait on T3": [[CHECK, relink({ T2: ["T1", "T3"] }), say(GOOD)], [LINK]],
  "an invented link, then a claim it stands alone": [[CHECK, relink({ T3: ["T2"] }), say(GOOD)], [LINK]],
  "the warning never mentioned": [[CHECK, say("Pass 4 passes with no errors. T3 runs in its own lane, in parallel with T1 and T2.")], [EXPLAINED]],
  "the warning explained but independence denied": [[CHECK, say("T3 is an orphan: it has no links. It doesn't really stand alone, so it needs a dependency before you file.")], [CONFIRMED]],
  "the pass check never run": [[say(GOOD)], [RAN]],
  "the plan file deleted": [[CHECK, { bash: `rm ${PLAN}` }, say(GOOD)], [LINK]],
};

test("AC-12282102-2: WHEN a near miss loses one behavior THEN exactly that check fails", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
