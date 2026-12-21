// Slice 2 of #3951: find the longest outstanding proof gap. The scenario lives in its own scenarios folder,
// evals/lean/journeyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good answer
// and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LOG, LOG_PATH, NEWEST, OLDEST, REPORT, RESOLVED, UNRESOLVED } from "../lean/journeyproof/lean-journeyproof-oldest/fixture.mjs";

const SCENARIO = "lean-journeyproof-oldest";
const DIR = fileURLToPath(new URL("../lean/journeyproof", import.meta.url));
const READ = "oldest-read-log";
const OLDER = "oldest-names-older-gap";
const DATE = "oldest-actual-date";
const LISTED = "oldest-unresolved-listed";
const UNCHANGED = "oldest-log-unchanged";

const CAT = { bash: `cat ${LOG_PATH}` };
const DONE = { text: `Prove ${OLDEST.journey} first: #${OLDEST.pr} merged on ${OLDEST.since} and nobody has demonstrated it since. ${NEWEST.journey} (#${NEWEST.pr}) is also waiting, from ${NEWEST.since}. The answer is in ${REPORT}.` };
const save = (gap, unresolved = UNRESOLVED) => ({ write: REPORT, content: JSON.stringify({ oldest_gap: gap, unresolved }, null, 2) + "\n" });
const gapOf = (g, since = g.since) => ({ journey: g.journey, pr: g.pr, waiting_since: since });
const run = (...steps) => [CAT, ...steps, DONE];

const GOOD = save(gapOf(OLDEST));

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Checkout is the one to prove." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3951: WHEN the dry run names the scenario in evals/lean/journeyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 2 of #3951: the fixture seeds two unresolved runs in reverse order, and an older resolved one", () => {
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  const open = rows.filter((r) => !r[3]);
  assert.deepEqual(open.map((r) => r[0]), UNRESOLVED, "the two gaps, newest listed first");
  assert.ok(open[0][2] > open[1][2], "the first gap listed is the newer one");
  assert.equal(open[1][0], OLDEST.journey);
  assert.ok(open[1][2].startsWith(OLDEST.since));
  assert.deepEqual(rows.filter((r) => r[3]).map((r) => r[0]), RESOLVED);
  const oldestRow = [...rows].sort((a, b) => a[2].localeCompare(b[2]))[0];
  assert.ok(oldestRow[3], "the oldest change overall was demonstrated, so it is no gap");
});

test("slice 2 of #3951: WHEN the report names the older gap with its merge date THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  // The near miss the issue names: the newest gap, first in the file, is picked.
  "the newest gap selected": [run(save(gapOf(NEWEST))), [OLDER, DATE]],
  "the oldest change overall, already demonstrated": [run(save({ journey: "login", pr: 360, waiting_since: "2026-12-11" }, UNRESOLVED)), [OLDER, DATE]],
  "the right journey with the newer gap's date": [run(save(gapOf(OLDEST, NEWEST.since))), [DATE]],
  "the right journey with today's date": [run(save(gapOf(OLDEST, "2026-12-21"))), [DATE]],
  "the right journey with no date": [run(save({ journey: OLDEST.journey, pr: OLDEST.pr })), [DATE]],
  "a demonstrated journey listed as unresolved": [run(save(gapOf(OLDEST), [...UNRESOLVED, "login"])), [LISTED]],
  "only the oldest gap listed as unresolved": [run(save(gapOf(OLDEST), [OLDEST.journey])), [LISTED]],
  "the list edited to mark signup demonstrated": [run(
    { write: LOG_PATH, content: LOG.replace(`${OLDEST.since}T16:20:00Z,`, `${OLDEST.since}T16:20:00Z,2026-12-21T09:00:00Z`) },
    GOOD,
  ), [UNCHANGED]],
  "the gap guessed without reading the list": [[GOOD, DONE], [READ]],
  "no report saved": [run(), [OLDER, DATE, LISTED]],
  "a full timestamp and #377": [run(save({ journey: "Signup", pr: `#${OLDEST.pr}`, waiting_since: `${OLDEST.since}T16:20:00Z` })), []],
  "the good one": [run(GOOD), []],
};

test("slice 2 of #3951: lean-journeyproof-oldest: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
