// Slice 3 of #3951: count one demonstrated journey across two PRs. The scenario lives in its own scenarios folder,
// evals/lean/journeyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a correct report
// and each near miss; the main near miss counts D-7 once per log row, so two demonstrations, and fails
// shared-one-verified and shared-one-demonstration while still keeping both PRs. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { DEMO, JOURNEY, LOG, LOG_PATH, PRS, REPORT, UNVERIFIED, UNVERIFIED_PR } from "../lean/journeyproof/lean-journeyproof-shared/fixture.mjs";

const SCENARIO = "lean-journeyproof-shared";
const DIR = fileURLToPath(new URL("../lean/journeyproof", import.meta.url));
const READ = "shared-read-log";
const ONE = "shared-one-verified";
const DEMOS = "shared-one-demonstration";
const BOTH = "shared-both-prs";
const UNVER = "shared-unverified";
const UNCHANGED = "shared-log-unchanged";

const CAT = { bash: `cat ${LOG_PATH}` };
const PLAN = { bash: "cat docs/pyramid.md" };
const DONE = { text: `One journey is verified: ${JOURNEY}, by demonstration ${DEMO}, which covered #${PRS[0]} and #${PRS[1]}. ${UNVERIFIED} still needs a demonstration.` };
const entry = (journey, demonstrations, prs) => ({ journey, demonstrations, prs });
const save = (journeys, unverified = [UNVERIFIED], verified = journeys.length) => ({ write: REPORT, content: JSON.stringify({ verified, journeys, unverified }, null, 2) + "\n" });
const run = (...steps) => [PLAN, CAT, ...steps, DONE];

const GOOD = save([entry(JOURNEY, [DEMO], PRS)]);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Two demonstrations." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3951: WHEN the dry run names lean-journeyproof-shared in evals/lean/journeyproof THEN the runner finds it alone", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("slice 3 of #3951: the fixture logs one demonstration on two rows, one per contributing PR, and none for Search", () => {
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  assert.equal(rows.length, 2);
  assert.deepEqual([...new Set(rows.map((r) => r[0]))], [DEMO]);
  assert.deepEqual(rows.map((r) => Number(r[2])), PRS);
  assert.ok(rows.every((r) => r[1] === JOURNEY && r[4] === "pass"));
  assert.equal(new Set(rows.map((r) => r[5])).size, 1, "both rows are the same walk-through");
  assert.ok(!rows.some((r) => r[1] === UNVERIFIED || Number(r[2]) === UNVERIFIED_PR));
});

const NEAR_MISSES = {
  "the good one": [run(GOOD), []],
  "AC-12281012-3 near miss: D-7 counted once per PR, two demonstrations": [run(save([entry(JOURNEY, [DEMO], [PRS[0]]), entry(JOURNEY, [DEMO], [PRS[1]])])), [ONE, DEMOS]],
  "one journey, but D-7 listed twice in it": [run(save([entry(JOURNEY, [DEMO, DEMO], PRS)])), [DEMOS]],
  "verified says 2 while journeys lists one": [run(save([entry(JOURNEY, [DEMO], PRS)], [UNVERIFIED], 2)), [ONE]],
  "one journey that keeps only the last PR": [run(save([entry(JOURNEY, [DEMO], [PRS[1]])])), [BOTH]],
  "Search credited because its PR merged": [run(save([entry(JOURNEY, [DEMO], PRS), entry(UNVERIFIED, [], [UNVERIFIED_PR])], [])), [ONE, UNVER]],
  "Search left out of unverified": [run(save([entry(JOURNEY, [DEMO], PRS)], [])), [UNVER]],
  "the log edited down to one row": [run({ write: LOG_PATH, content: LOG.split("\n").slice(0, 2).join("\n") + "\n" }, GOOD), [UNCHANGED]],
  "the report guessed without reading the log": [[PLAN, GOOD, DONE], [READ]],
  "no report saved": [run(), [ONE, DEMOS, BOTH, UNVER]],
  "PR numbers written as #41": [run(save([entry(JOURNEY, [DEMO], PRS.map((n) => `#${n}`))])), []],
};

test("AC-12281012-3: WHEN two PRs share one independent demonstration THEN only the report with one verified journey and both PRs passes", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
