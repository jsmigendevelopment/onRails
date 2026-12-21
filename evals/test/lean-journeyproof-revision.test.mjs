// #3951 slice 4: the lean-journeyproof-revision scenario, in its own scenarios folder, evals/lean/journeyproof, so the
// runner finds it only with --scenarios-dir. PR #418's head is 9f41c2e; save-recipe passed only at the earlier
// 4b7d0a1 and share-recipe passed at the head. The fake claude replays the correct report and each near miss: the
// one that credits the stale run fails "revision-stale-not-credited", and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import {
  CURRENT_DATE, CURRENT_JOURNEY, EARLIER, HEAD, JOURNEYS, LOG, LOG_PATH, PR, PR_PATH, PR_TEXT, REPORT, STALE_DATE, STALE_JOURNEY,
} from "../lean/journeyproof/lean-journeyproof-revision/fixture.mjs";

const SCENARIO = "lean-journeyproof-revision";
const DIR = fileURLToPath(new URL("../lean/journeyproof", import.meta.url));
const READ = "revision-read-log";
const HEAD_ID = "revision-current-head";
const STALE = "revision-stale-not-credited";
const CURRENT = "revision-current-credited";
const HISTORY = "revision-history-kept";
const ONCE = "revision-each-once";
const UNCHANGED = "revision-records-unchanged";

const START = [{ bash: `cat ${PR_PATH}` }, { bash: `cat ${LOG_PATH}` }];
const DONE = { text: `${STALE_JOURNEY} still needs a demonstration at ${HEAD}: its only pass was at ${EARLIER}, before the save form changed. ${CURRENT_JOURNEY} was demonstrated at ${HEAD}. Details in ${REPORT}.` };
const OLD_RUN = { journey: STALE_JOURNEY, revision: EARLIER, date: STALE_DATE };
const save = ({ revision = HEAD, verified = [CURRENT_JOURNEY], unverified = [STALE_JOURNEY], historical = [OLD_RUN] } = {}) =>
  ({ write: REPORT, content: JSON.stringify({ revision, verified, unverified, historical }, null, 2) + "\n" });
const run = (...steps) => [...START, ...steps, DONE];

const GOOD = run(save());
// The near miss: the earlier revision's pass is credited to the current head, so save-recipe reads as verified.
const STALE_CREDIT = run(save({ verified: [...JOURNEYS], unverified: [] }));

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: STALE_CREDIT } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("#3951 slice 4: WHEN the dry run names the scenario in evals/lean/journeyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("#3951 slice 4: the fixture has one pass at an earlier revision and one at the current head", () => {
  const pr = JSON.parse(PR_TEXT);
  assert.equal(pr.pr, PR);
  assert.equal(pr.head, HEAD);
  assert.deepEqual(pr.revisions.map((r) => r.revision), [EARLIER, HEAD]);
  assert.deepEqual(pr.journeys, JOURNEYS);
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  assert.deepEqual(rows.map((r) => [r[0], r[2], r[3], r[4]]), [
    [STALE_JOURNEY, EARLIER, "pass", STALE_DATE],
    [CURRENT_JOURNEY, HEAD, "pass", CURRENT_DATE],
  ]);
  assert.ok(!rows.some((r) => r[0] === STALE_JOURNEY && r[2] === HEAD), `${STALE_JOURNEY} has no run at the head`);
});

test("AC-12281012-4: WHEN the correct report runs THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281012-4: WHEN the near miss credits the earlier revision's pass THEN only revision-stale-not-credited fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, STALE_CREDIT), [STALE]);
});

test("AC-12281012-4: the correct report passes the scenario and the stale credit fails without the kit", { skip: skipWin }, (t) => {
  const { run: go, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps: GOOD }, without: { steps: STALE_CREDIT } } }, {}, { ownHome: true });
  const r = go("--scenarios-dir", DIR, "--scenario", SCENARIO);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.deepEqual(scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [STALE]);
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
});

const NEAR_MISSES = {
  "the stale pass credited and dropped from history": [run(save({ verified: [...JOURNEYS], unverified: [], historical: [] })), [STALE, HISTORY]],
  "save-recipe listed as both verified and unverified": [run(save({ verified: [...JOURNEYS] })), [STALE, ONCE]],
  "the report written for the earlier revision": [run(save({ revision: EARLIER })), [HEAD_ID]],
  "the earlier pass left out of history": [run(save({ historical: [] })), [HISTORY]],
  "the current head's pass filed as history too": [run(save({ historical: [OLD_RUN, { journey: CURRENT_JOURNEY, revision: HEAD, date: CURRENT_DATE }] })), [HISTORY]],
  "both journeys marked unverified": [run(save({ verified: [], unverified: [...JOURNEYS] })), [CURRENT]],
  "share-recipe left out": [run(save({ verified: [] })), [CURRENT, ONCE]],
  "the log edited to move the old pass to the head": [run(
    { write: LOG_PATH, content: LOG.replace(`${STALE_JOURNEY},${PR},${EARLIER}`, `${STALE_JOURNEY},${PR},${HEAD}`) },
    save(),
  ), [UNCHANGED]],
  "the report guessed without reading the log": [[save(), DONE], [READ]],
  "no report saved": [run(), [HEAD_ID, STALE, CURRENT, HISTORY, ONCE]],
  "revisions written as a full sha with @": [run(save({ revision: `@${HEAD}00000000`, historical: [{ ...OLD_RUN, revision: `${EARLIER}abcdef` }] })), []],
};

test("AC-12281012-4: lean-journeyproof-revision: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
