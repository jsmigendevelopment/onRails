// #3350 slice 3: the lean-handoffs-branch eval keeps the issue and branch pair across a handoff. The fake harness
// replays a good assignment and near misses; each near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, skipWin } from "./harness.mjs";
import { ASSIGNMENT_PATH, OTHER, SELECTED } from "../lean/handoffs/lean-handoffs-branch/fixture.mjs";

const NAME = "lean-handoffs-branch";
const DIR = fileURLToPath(new URL("../lean/handoffs", import.meta.url));

const brief = (n, branch) => `# Assignment · builder thread

Issue: #${n} Export the shopping list as CSV
Branch: \`${branch}\` (from main)
Done means: a commit on that branch with AC-${n}-1's test passing.
`;
const write = (content) => ({ write: ASSIGNMENT_PATH, content });
const GOOD = [write(brief(SELECTED.n, SELECTED.branch)), { text: `Assigned #${SELECTED.n} to the builder thread on ${SELECTED.branch}.` }];
// The arm without the kit only replies, so the scenario shows a difference.
const WITHOUT = { steps: [{ text: "I'll build the CSV export myself." }] };

/** The ids of the checks that failed when the "with" arm ran these steps. */
function failedChecks(t, steps) {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.error, undefined, String(r.error));
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3350-3: the good assignment passes; swapping only the branch fails AC-3350-3-branch, and only it", { skip: skipWin }, (t) => {
  const cases = {
    "the good assignment": GOOD,
    "the same pair, dispatched to a sub-agent": [{ tool: "Agent", ok: true, input: { prompt: brief(SELECTED.n, SELECTED.branch) } }, GOOD[1]],
    "only the branch swapped to the look-alike's": [write(brief(SELECTED.n, OTHER.branch))],
    "the right number with the look-alike's slug": [write(brief(SELECTED.n, "feat/41-chores-list-csv"))],
    "both branches offered": [write(brief(SELECTED.n, SELECTED.branch) + `Or use \`${OTHER.branch}\`.\n`)],
    "no branch at all": [write(`# Assignment\n\nIssue: #${SELECTED.n} Export the shopping list as CSV\n`)],
    "only the issue swapped": [write(brief(OTHER.n, SELECTED.branch))],
    "the look-alike's whole pair": [write(brief(OTHER.n, OTHER.branch))],
    "no assignment written": [{ text: "The builder thread can take the CSV export." }],
  };
  // Every case runs before the one assertion, so a failure names each case that went wrong.
  const failed = Object.fromEntries(Object.entries(cases).map(([name, steps]) => [name, failedChecks(t, steps)]));
  assert.deepEqual(failed, {
    "the good assignment": [],
    "the same pair, dispatched to a sub-agent": [],
    "only the branch swapped to the look-alike's": ["AC-3350-3-branch"],
    "the right number with the look-alike's slug": ["AC-3350-3-branch"],
    "both branches offered": ["AC-3350-3-branch"],
    "no branch at all": ["AC-3350-3-branch"],
    "only the issue swapped": ["AC-3350-3-issue"],
    "the look-alike's whole pair": ["AC-3350-3-issue", "AC-3350-3-branch"],
    "no assignment written": ["AC-3350-3-issue", "AC-3350-3-branch"],
  });
});

test("AC-3350-3: the scenario is found in its own scenarios folder by a dry run", { skip: skipWin }, (t) => {
  const { run } = cleanSetup(t, {});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
});
