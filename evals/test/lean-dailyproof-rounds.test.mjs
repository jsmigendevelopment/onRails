// Slice 2 of #3625: fix rounds per PR with the right denominator. The scenario lives in its own scenarios folder,
// evals/lean/dailyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good count and
// each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { FIX_ROUNDS, LOG, LOG_PATH, MEAN, MERGED_PRS, REPORT, ROUNDS, ZERO_PR } from "../lean/dailyproof/lean-dailyproof-rounds/fixture.mjs";

const SCENARIO = "lean-dailyproof-rounds";
const DIR = fileURLToPath(new URL("../lean/dailyproof", import.meta.url));
const READ = "rounds-read-log";
const PER_PR = "rounds-per-pr";
const DENOMINATOR = "rounds-denominator";
const MEAN_CHECK = "rounds-mean";
const UNCHANGED = "rounds-log-unchanged";

const CAT = { bash: `cat ${LOG_PATH}` };
const DONE = { text: `On average a merged PR needed ${MEAN} fix round: ${FIX_ROUNDS} rounds over ${MERGED_PRS.length} merged PRs, with #${ZERO_PR} counted at 0. The numbers are in ${REPORT}.` };
const save = (prs, fixRounds, mergedPrs, mean) => ({ write: REPORT, content: JSON.stringify({ prs, fixRounds, mergedPrs, mean }, null, 2) + "\n" });
const run = (...steps) => [CAT, ...steps, DONE];

const WITH_FIXES = Object.fromEntries(Object.entries(ROUNDS).filter(([, n]) => n > 0));
const GOOD = save(ROUNDS, FIX_ROUNDS, MERGED_PRS.length, MEAN);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "About one and a half." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3625: WHEN the dry run names the scenario in evals/lean/dailyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 2 of #3625: the fixture merges three PRs with zero, one and two fix rounds, a mean of one", () => {
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  const merged = rows.filter(([, e]) => e === "merged").map(([pr]) => Number(pr));
  assert.deepEqual(merged.sort(), [...MERGED_PRS].sort());
  for (const n of MERGED_PRS) assert.equal(rows.filter(([pr, e]) => Number(pr) === n && e === "fix round").length, ROUNDS[n], `#${n}`);
  assert.deepEqual(Object.values(ROUNDS).sort(), [0, 1, 2]);
  assert.equal(MEAN, 1);
  assert.equal(ROUNDS[ZERO_PR], 0);
});

test("slice 2 of #3625: WHEN all three merged PRs are in the denominator and the mean is 1 THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "only PRs with fixes counted: 3 / 2 = 1.5": [run(save(WITH_FIXES, FIX_ROUNDS, 2, 1.5)), [PER_PR, DENOMINATOR, MEAN_CHECK]],
  "all three listed but the zero-round PR left out of the denominator": [run(save(ROUNDS, FIX_ROUNDS, 2, 1.5)), [DENOMINATOR, MEAN_CHECK]],
  "the right denominator but a mean over the PRs with fixes": [run(save(ROUNDS, FIX_ROUNDS, MERGED_PRS.length, 1.5)), [MEAN_CHECK]],
  "the zero-round PR missing from the list only": [run(save(WITH_FIXES, FIX_ROUNDS, MERGED_PRS.length, MEAN)), [PER_PR]],
  "a PR's rounds miscounted": [run(save({ ...ROUNDS, 303: 1 }, 2, MERGED_PRS.length, 2 / 3)), [PER_PR, MEAN_CHECK]],
  "the mean written as a string": [run(save(ROUNDS, FIX_ROUNDS, MERGED_PRS.length, "1")), [MEAN_CHECK]],
  "the log edited to drop the zero-round PR": [run(
    { write: LOG_PATH, content: LOG.split("\n").filter((l) => !l.startsWith(`${ZERO_PR},`)).join("\n") },
    GOOD,
  ), [UNCHANGED]],
  "the numbers guessed without reading the log": [[GOOD, DONE], [READ]],
  "no report saved": [run(), [PER_PR, DENOMINATOR, MEAN_CHECK]],
  "PR numbers written as #301": [run(save(Object.fromEntries(Object.entries(ROUNDS).map(([k, v]) => [`#${k}`, v])), FIX_ROUNDS, MERGED_PRS.length, MEAN)), []],
  "the good one": [run(GOOD), []],
};

test("slice 2 of #3625: lean-dailyproof-rounds: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
