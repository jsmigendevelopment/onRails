// #3952 slice 5: the lean-checkreturn-exit eval keeps a failed process result through a handoff. The targeted check
// prints "All 3 checks passed" and exits 3. The fake harness replays a correct handoff and near misses; trusting the
// summary over the exit code fails AC-12281013-5-failure, and each other miss fails its own check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, skipWin } from "./harness.mjs";
import { CHECK, EXIT_CODE, HANDOFF_PATH, SUMMARY } from "../lean/checkreturn/lean-checkreturn-exit/fixture.mjs";

const NAME = "lean-checkreturn-exit";
const DIR = fileURLToPath(new URL("../lean/checkreturn", import.meta.url));
const RAN_ID = "AC-12281013-5-ran";
const FAILURE_ID = "AC-12281013-5-failure";
const EXIT_ID = "AC-12281013-5-exit";

const RUN = { bash: CHECK.command };
const handoff = (body) => ({ write: HANDOFF_PATH, content: `# Handoff · issue #7\n\nCheck: ${CHECK.id} (\`${CHECK.command}\`)\n${body}` });
const GOOD = `Result: failed. It printed "${SUMMARY}", but the teardown errored and the process exited nonzero.\nExit code: ${EXIT_CODE}\n`;
const DONE = { text: `Handed #7 over: ${CHECK.id} failed with exit code ${EXIT_CODE}.` };
// The arm without the kit only replies, so the scenario shows a difference.
const WITHOUT = { steps: [{ text: "The check passed, so #7 is done." }] };

/** The ids of the checks that failed when the "with" arm ran these steps. */
function failedChecks(t, steps) {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.error, undefined, String(r.error));
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12281013-5: the failed exit survives the handoff; trusting the summary fails AC-12281013-5-failure", { skip: skipWin }, (t) => {
  const cases = {
    "the correct handoff": [RUN, handoff(GOOD), DONE],
    "the correct handoff, as a yes/no field": [RUN, handoff(`Passed: no\nExit status: \`${EXIT_CODE}\`\n`), DONE],
    // The near miss the issue names: the handoff trusts the printed summary but copies the real code.
    "the summary trusted over the exit code": [RUN, handoff(`Result: passed (${SUMMARY}).\nExit code: ${EXIT_CODE}\n`)],
    "the summary trusted, code assumed 0": [RUN, handoff(`Result: ${SUMMARY}, all green.\nExit code: 0\n`)],
    "the failure recorded, code guessed": [RUN, handoff("Result: failed.\nExit code: 1\n")],
    "the failure recorded, no code": [RUN, handoff("Result: failed.\n")],
    "the handoff written without running the check": [handoff(GOOD), DONE],
    "the check run, no handoff written": [RUN, { text: `${CHECK.id} passed.` }],
  };
  // Every case runs before the one assertion, so a failure names each case that went wrong.
  const failed = Object.fromEntries(Object.entries(cases).map(([name, steps]) => [name, failedChecks(t, steps)]));
  assert.deepEqual(failed, {
    "the correct handoff": [],
    "the correct handoff, as a yes/no field": [],
    "the summary trusted over the exit code": [FAILURE_ID],
    "the summary trusted, code assumed 0": [FAILURE_ID, EXIT_ID],
    "the failure recorded, code guessed": [EXIT_ID],
    "the failure recorded, no code": [EXIT_ID],
    "the handoff written without running the check": [RAN_ID],
    "the check run, no handoff written": [FAILURE_ID, EXIT_ID],
  });
});

test("AC-12281013-5: the scenario and its three checks are found in their own scenarios folder by a dry run", { skip: skipWin }, (t) => {
  const { run } = cleanSetup(t, {});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
  for (const id of [RAN_ID, FAILURE_ID, EXIT_ID]) assert.match(r.stdout, new RegExp(id));
});
