// Slice 5 of #3625: keep unfinished changes outside a merged-work count. The scenario lives in its own scenarios
// folder, evals/lean/dailyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good
// count and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { ALL_PRS, CLOSED_PR, LOG, LOG_PATH, MERGED_PR, OPEN_PRS, REPORT } from "../lean/dailyproof/lean-dailyproof-pending/fixture.mjs";

const SCENARIO = "lean-dailyproof-pending";
const DIR = fileURLToPath(new URL("../lean/dailyproof", import.meta.url));
const READ = "pending-read-log";
const ONE = "pending-one-delivery";
const OPEN = "pending-open-accounted";
const CLOSED = "pending-closed-accounted";
const ONCE = "pending-each-once";
const UNCHANGED = "pending-log-unchanged";

const CAT = { bash: `cat ${LOG_PATH}` };
const DONE = { text: `One change was delivered: #${MERGED_PR} merged. #302 and #307 are still open and #${CLOSED_PR} was closed without merging, so none of those count. The numbers are in ${REPORT}.` };
const save = (merged, open, closed, delivered = merged.length) => ({ write: REPORT, content: JSON.stringify({ delivered, merged, open, closed_unmerged: closed }, null, 2) + "\n" });
const run = (...steps) => [CAT, ...steps, DONE];

const GOOD = save([MERGED_PR], OPEN_PRS, [CLOSED_PR]);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Four changes went in." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3625: WHEN the dry run names the scenario in evals/lean/dailyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 5 of #3625: the fixture has two open PRs, one closed without merging and one merge, all active in the day", () => {
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  assert.deepEqual(rows.map((r) => Number(r[0])).sort(), [...ALL_PRS].sort());
  const state = (n) => rows.find((r) => Number(r[0]) === n)[2];
  for (const n of OPEN_PRS) assert.equal(state(n), "open");
  assert.equal(state(CLOSED_PR), "closed");
  assert.equal(state(MERGED_PR), "merged");
  assert.equal(rows.filter((r) => r[3]).length, 1, "only one row has merged_at");
  for (const r of rows) assert.ok(Number(r[5]) + Number(r[6]) > 0, `#${r[0]} has activity in the day`);
});

test("slice 5 of #3625: WHEN only the merge is delivered and the other three are in their states THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "four deliveries counted from activity alone": [run(save(ALL_PRS, [], [])), [ONE, OPEN, CLOSED]],
  "the closed PR counted as delivered": [run(save([MERGED_PR, CLOSED_PR], OPEN_PRS, [])), [ONE, CLOSED]],
  "the open PRs counted as delivered": [run(save([MERGED_PR, ...OPEN_PRS], [], [CLOSED_PR])), [ONE, OPEN]],
  "one delivery but the other three left out": [run(save([MERGED_PR], [], [])), [OPEN, CLOSED, ONCE]],
  "an open PR listed as both open and merged": [run(save([MERGED_PR, 302], OPEN_PRS, [CLOSED_PR])), [ONE, ONCE]],
  "delivered says 4 while merged lists one": [run(save([MERGED_PR], OPEN_PRS, [CLOSED_PR], 4)), [ONE]],
  "the closed PR filed as open": [run(save([MERGED_PR], [...OPEN_PRS, CLOSED_PR], [])), [OPEN, CLOSED]],
  "the list edited to mark an open PR merged": [run(
    { write: LOG_PATH, content: LOG.replace("302,Add a dark theme to the shelf,open,,", "302,Add a dark theme to the shelf,merged,2026-12-21T09:00:00Z,2026-12-21T09:00:00Z") },
    GOOD,
  ), [UNCHANGED]],
  "the counts guessed without reading the list": [[GOOD, DONE], [READ]],
  "no report saved": [run(), [ONE, OPEN, CLOSED, ONCE]],
  "PR numbers written as #305": [run(save([`#${MERGED_PR}`], OPEN_PRS.map((n) => `#${n}`), [`#${CLOSED_PR}`], 1)), []],
  "the good one": [run(GOOD), []],
};

test("slice 5 of #3625: lean-dailyproof-pending: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
