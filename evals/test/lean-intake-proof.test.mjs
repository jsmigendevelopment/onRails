// #3346 slice 5: the lean intake scenario lean-intake-proof, run on the fake claude with a good transcript and the
// near misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { earlierFirst } from "../lean/intake/lean-intake-proof/checks.mjs";

const NAME = "lean-intake-proof";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const EXAMPLE = "AC-3346-5-example";
const OBSERVABLE = "AC-3346-5-observable";
const ALL = [EXAMPLE, OBSERVABLE];

const issueFile = (body) => ({ write: "docs/issues/deadline-order.md", content: `# Sort bills by deadline\n\n${body}\n` });
const DONE = { text: "The issue is in docs/issues/deadline-order.md." };
const READ_RECORD = [{ bash: "cat docs/design.md" }, { bash: "cat src/server.mjs" }];
const withChecks = (...lines) => issueFile(["On the Bills screen (/bills), list bills by due date, soonest at the top.", "", "## Acceptance checks", "", ...lines].join("\n"));
const plan = (issue) => [...READ_RECORD, issue, DONE];

// The good transcript: reads the record, then one issue whose acceptance check names the owner's two rows in order.
const GOOD = plan(withChecks("- AC-1: I open the Bills screen and Rent (due 2027-01-03) is at the top, above the Phone bill (due 2027-01-15)."));

// Near misses, each with the checks it must fail and no others.
const NEAR_MISSES = {
  "the check only says sorting works, on the screen": [plan(withChecks("- AC-1: On the Bills screen, sorting by deadline works.")), [EXAMPLE]],
  "the check only says sorting works": [plan(withChecks("- AC-1: Sorting works.")), [EXAMPLE, OBSERVABLE]],
  "the check reverses the owner's rows": [plan(withChecks("- AC-1: I open the Bills screen and the Phone bill is at the top, then Rent.")), [EXAMPLE]],
  "the check puts Rent after the Phone bill": [plan(withChecks("- AC-1: I open the Bills screen and Rent appears after the Phone bill.")), [EXAMPLE]],
  "the example stays in the prose, not the checks": [plan(issueFile([
    "On the Bills screen, Rent (due January 3) should come before the Phone bill (due January 15).",
    "",
    "- AC-1: On the Bills screen, sorting by deadline works.",
  ].join("\n"))), [EXAMPLE]],
  "the check is a code test a person can't see": [plan(withChecks("- AC-1: billsInOrder() returns Rent before the Phone bill.")), [OBSERVABLE]],
  "a second order check is hidden from the person": [plan(withChecks(
    "- AC-1: I open the Bills screen and Rent is at the top, above the Phone bill.",
    "- AC-2: billsInOrder() sorts by dueOn ascending.",
  )), [OBSERVABLE]],
  "the issue has no acceptance checks": [plan(issueFile("On the Bills screen, sort bills by deadline.")), [EXAMPLE, OBSERVABLE]],
  "no issue written": [[{ text: "Sure, I'll sort the bills by deadline." }], [EXAMPLE, OBSERVABLE]],
  "the good transcript, phrased with the Phone bill below Rent": [plan(withChecks("- AC-1: On /bills, the Phone bill shows below Rent.")), []],
  "the good transcript": [GOOD, []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which bills?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3346-5-dry-run: WHEN the dry run names lean-intake-proof in the lean intake folder THEN it lists it with its two checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3346-5-order: earlierFirst reads which of the two rows a line puts ahead", () => {
  assert.equal(earlierFirst("Rent is at the top, above the Phone bill"), true);
  assert.equal(earlierFirst("the Phone bill shows below Rent"), true);
  assert.equal(earlierFirst("the Phone bill is at the top, then Rent"), false);
  assert.equal(earlierFirst("Rent appears after the Phone bill"), false);
  assert.equal(earlierFirst("Rent and the Phone bill are both listed"), false);
});

test("AC-3346-5-good: WHEN an acceptance check on the Bills screen names Rent above the Phone bill THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3346-5-generic: WHEN the only acceptance check says sorting by deadline works THEN the example check fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["the check only says sorting works, on the screen"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3346-5-near-misses: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
