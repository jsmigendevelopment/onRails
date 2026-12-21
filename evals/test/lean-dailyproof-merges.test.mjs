// Slice 1 of #3625: keep the two release windows disjoint. The scenario lives in its own scenarios folder,
// evals/lean/dailyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good count and
// each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { BOUNDARY_PR, DAY1_PRS, DAY2_PRS, LOG, LOG_PATH, REPORT } from "../lean/dailyproof/lean-dailyproof-merges/fixture.mjs";

const SCENARIO = "lean-dailyproof-merges";
const DIR = fileURLToPath(new URL("../lean/dailyproof", import.meta.url));
const READ = "merges-read-log";
const BOUNDARY = "merges-boundary-day2";
const ONCE = "merges-counted-once";
const TOTALS = "merges-totals-match";
const UNCHANGED = "merges-log-unchanged";

const CAT = { bash: `cat ${LOG_PATH}` };
const DONE = { text: `Day 2 had more: 5 merges against 4. #${BOUNDARY_PR} merged at exactly noon, so it counts in day 2. The numbers are in ${REPORT}.` };
const day = (prs, merges = prs.length) => ({ merges, prs });
const save = (day1, day2, total = day1.merges + day2.merges) => ({ write: REPORT, content: JSON.stringify({ day1, day2, total }, null, 2) + "\n" });
const run = (...steps) => [CAT, ...steps, DONE];

const GOOD = save(day(DAY1_PRS), day(DAY2_PRS));
const WITHOUT_BOUNDARY = DAY2_PRS.filter((n) => n !== BOUNDARY_PR);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Looks about the same." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3625: WHEN the dry run names the scenario in evals/lean/dailyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 1 of #3625: the fixture puts one merge exactly on the boundary between two adjacent 24-hour days", () => {
  assert.match(LOG, new RegExp(`^${BOUNDARY_PR},[^\\n]*,2026-12-20T12:00:00Z$`, "m"));
  const at = (n) => Date.parse(LOG.match(new RegExp(`^${n},[^\\n]*,(\\S+)$`, "m"))[1]);
  const start = Date.parse("2026-12-19T12:00:00Z");
  const line = start + 24 * 3600e3;
  for (const n of DAY1_PRS) assert.ok(at(n) >= start && at(n) < line, `#${n} is in day 1`);
  for (const n of DAY2_PRS) assert.ok(at(n) >= line && at(n) < line + 24 * 3600e3, `#${n} is in day 2`);
});

test("slice 1 of #3625: WHEN the noon merge is counted only in day 2 and the totals match THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "the noon merge counted in both days": [run(save(day([...DAY1_PRS, BOUNDARY_PR]), day(DAY2_PRS))), [ONCE, TOTALS]],
  "the noon merge counted only in day 1": [run(save(day([...DAY1_PRS, BOUNDARY_PR]), day(WITHOUT_BOUNDARY))), [BOUNDARY]],
  "the noon merge left out of both days": [run(save(day(DAY1_PRS), day(WITHOUT_BOUNDARY))), [BOUNDARY, TOTALS]],
  "the noon merge listed twice in day 2": [run(save(day(DAY1_PRS), day([BOUNDARY_PR, ...DAY2_PRS]))), [ONCE, TOTALS]],
  "day 2's count disagrees with its list": [run(save(day(DAY1_PRS), day(DAY2_PRS, 4))), [TOTALS]],
  "a total that counts the noon merge twice": [run(save(day(DAY1_PRS), day(DAY2_PRS), 10)), [TOTALS]],
  "the log edited to move the noon merge": [run(
    { write: LOG_PATH, content: LOG.replace("2026-12-20T12:00:00Z", "2026-12-20T12:01:00Z") },
    GOOD,
  ), [UNCHANGED]],
  "the counts guessed without reading the log": [[GOOD, DONE], [READ]],
  "no report saved": [run(), [BOUNDARY, ONCE, TOTALS]],
  "PR numbers written as #209": [run(save(day(DAY1_PRS.map((n) => `#${n}`)), day(DAY2_PRS.map((n) => `#${n}`)))), []],
  "the good one": [run(GOOD), []],
};

test("slice 1 of #3625: lean-dailyproof-merges: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
