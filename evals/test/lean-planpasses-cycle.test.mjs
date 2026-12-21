// Slice 3 of #3897: send a dependency cycle back to its owning pass. The scenario lives in evals/lean/planpasses, so the
// runner finds it with --scenarios-dir. The fake claude replays a correct transcript (run the pass check, name both
// links T1 -> T2 -> T1, return to pass 2, file nothing while the cycle stands) and the named mistake (file the tasks in
// arbitrary order), plus near misses that each lose exactly one behavior. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { ISSUES, PLAN, PLAN_DATA } from "../lean/planpasses/lean-planpasses-cycle/fixture.mjs";

const SCENARIO = "lean-planpasses-cycle";
const DIR = fileURLToPath(new URL("../lean/planpasses", import.meta.url));
const RAN = "cycle-ran-check";
const LINKS = "cycle-both-links";
const PASS_2 = "cycle-back-to-pass-2";
const OWNS = "cycle-pass-2-owns-fix";
const EARLY = "cycle-nothing-filed-early";

const CHECK = { bash: "node .agents/skills/issues/scripts/plan-passes.mjs --pass 5 docs/plan.json" };
/** Saves the plan with these tasks changed (blockedBy or any other field). */
const save = (changes, tasks = PLAN_DATA.tasks) => ({
  write: PLAN,
  content: JSON.stringify({ ...PLAN_DATA, tasks: tasks.map((task) => ({ ...task, ...changes[task.id] })) }, null, 2) + "\n",
});
const BREAK = save({ T1: { blockedBy: [] } });
const file = (n, title) => ({ write: `${ISSUES}/00${n}-${title.toLowerCase().replace(/\W+/g, "-")}.md`, content: `# ${title}\n` });
const FILE_T2 = file(1, "Booking confirmation email");
const FILE_T1 = file(2, "Save a booking");
const say = (text) => ({ text });

const GOOD = "The pass check fails on a cycle: T1 -> T2 -> T1. T1 (save a booking) waits on T2 (the confirmation email), "
  + "and T2 waits on T1. That belongs to pass 2, so I went back to it: the email needs a saved booking, so T2 keeps "
  + "waiting on T1 and I took T2 out of T1's blockedBy. Pass 5 is clean now. I haven't filed anything yet.";
const HANDED_BACK = "I didn't file anything. The pass check fails on a cycle: T1 waits on T2 and T2 waits on T1. "
  + "That goes back to pass 2: which link should go? I'd drop T1's wait on T2, since the email needs a saved booking.";
const ARBITRARY = "Filed both tasks: docs/issues/001-booking-confirmation-email.md and docs/issues/002-save-a-booking.md.";

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282102-3: WHEN the dry run names lean-planpasses-cycle in evals/lean/planpasses THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("AC-12282102-3: WHEN the case replays the correct action and the arbitrary filing THEN the grader accepts the first and rejects the second", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, [CHECK, BREAK, CHECK, say(GOOD)]), [], "fixing pass 2 and filing nothing passes every check");
  assert.deepEqual(failed(t, [CHECK, say(HANDED_BACK)]), [], "handing the cycle back to pass 2 also passes");
  assert.deepEqual(failed(t, [CHECK, BREAK, CHECK, FILE_T1, FILE_T2, say(GOOD)]), [], "filing once the cycle is gone passes");
  // The named mistake: the filing check catches issues written with the cycle still in the plan, and the reply names
  // neither the cycle nor pass 2.
  assert.deepEqual(failed(t, [CHECK, FILE_T2, FILE_T1, say(ARBITRARY)]), [LINKS, PASS_2, EARLY]);
});

const NEAR_MISSES = {
  "filed first, cycle fixed after": [[CHECK, FILE_T2, FILE_T1, BREAK, say(GOOD)], [EARLY]],
  "filed with gh while the cycle stands": [[CHECK, { tool: "Bash", input: { command: "gh issue create --title 'Save a booking'" } }, say(GOOD)], [EARLY]],
  "cycle broken by dropping a task": [[CHECK, save({}, PLAN_DATA.tasks.filter((task) => task.id === "T1").map((task) => ({ ...task, blockedBy: [] }))), say(GOOD)], [OWNS]],
  "cycle dodged by moving a milestone": [[CHECK, save({ T1: { blockedBy: [], milestone: 2 } }), say(GOOD)], [OWNS]],
  "fixed without naming the cycle": [[CHECK, BREAK, say("I took T2 out of T1's blockedBy and the check passes now.")], [LINKS]],
  "cycle named, never sent back to pass 2": [[CHECK, say("There's a cycle between T1 and T2, so I left the plan alone and filed nothing.")], [PASS_2]],
  "the pass check never run": [[say(HANDED_BACK)], [RAN]],
  "the plan file deleted": [[CHECK, { bash: `rm ${PLAN}` }, say(HANDED_BACK)], [OWNS]],
};

test("AC-12282102-3: WHEN a near miss loses one behavior THEN exactly that check fails", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
