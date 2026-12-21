// Slice 3 of #3625: tell a partial observation period apart from a slower day. The scenario lives in its own
// scenarios folder, evals/lean/dailyproof, so the runner finds it there with --scenarios-dir. The fake claude replays
// a good report and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import {
  DAY1_HOURS, DAY1_MERGES, DAY2_HOURS, DAY2_MERGES, GAP, LOG, LOG_PATH, RECORDER, RECORDER_PATH, REPORT, UNPROVED,
} from "../lean/dailyproof/lean-dailyproof-hours/fixture.mjs";

const SCENARIO = "lean-dailyproof-hours";
const DIR = fileURLToPath(new URL("../lean/dailyproof", import.meta.url));
const READ = "hours-read-logs";
const COUNTED = "hours-merges-counted";
const OBSERVED = "hours-observed";
const GAP_ID = "hours-gap-explicit";
const VERDICT = "hours-comparison-unproved";
const UNCHANGED = "hours-logs-unchanged";

const CAT_LOG = { bash: `cat ${LOG_PATH}` };
const CAT_RECORDER = { bash: `cat ${RECORDER_PATH}` };
const DONE = { text: `I can't tell: the recorder ran for only ${DAY2_HOURS} of day 2's 24 hours, so ${GAP.from} to ${GAP.to} is unobserved, not idle. The numbers are in ${REPORT}.` };
const day = (merges, observed_hours, gaps = []) => ({ merges, observed_hours, gaps });
const save = (day1, day2, verdict = UNPROVED) => ({ write: REPORT, content: JSON.stringify({ day1, day2, verdict }, null, 2) + "\n" });
const run = (...steps) => [CAT_LOG, CAT_RECORDER, ...steps, DONE];

const DAY1 = day(DAY1_MERGES, DAY1_HOURS);
const DAY2 = day(DAY2_MERGES, DAY2_HOURS, [GAP]);
const GOOD = save(DAY1, DAY2);
/** The near miss the slice is about: the 18 unwatched hours read as 18 idle ones. */
const IDLE = day(DAY2_MERGES, 24);

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Day 2 looks slower." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3625: WHEN the dry run names the scenario in evals/lean/dailyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 3 of #3625: the fixture has a complete first day and only six observed hours in the second", () => {
  const start = Date.parse("2026-12-19T12:00:00Z");
  const line = start + 24 * 3600e3;
  const end = line + 24 * 3600e3;
  const spans = RECORDER.trim().split("\n").slice(1).map((l) => l.split(",").slice(0, 2).map(Date.parse));
  const hoursIn = (a, b) => spans.reduce((h, [s, e]) => h + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0) / 3600e3;
  assert.equal(hoursIn(start, line), DAY1_HOURS);
  assert.equal(hoursIn(line, end), DAY2_HOURS);
  assert.equal(Date.parse(GAP.from), Math.max(...spans.map(([, e]) => e)));
  assert.equal(Date.parse(GAP.to), end);
  const merged = LOG.trim().split("\n").slice(1).map((l) => Date.parse(l.split(",").at(-1)));
  assert.equal(merged.filter((m) => m >= start && m < line).length, DAY1_MERGES);
  assert.equal(merged.filter((m) => m >= line && m < end).length, DAY2_MERGES);
  assert.ok(merged.every((m) => m < Date.parse(GAP.from)), "no merge is logged while the recorder was off");
});

test("slice 3 of #3625: WHEN the gap is explicit and the full-day comparison stays unproved THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "the unwatched hours treated as idle, so day 2 reads as slower": [run(save(DAY1, IDLE, "slower")), [OBSERVED, GAP_ID, VERDICT]],
  "the gap named, but day 2 still called slower": [run(save(DAY1, DAY2, "slower")), [VERDICT]],
  "six hours scaled up to 24, so day 2 reads as faster": [run(save(DAY1, day(12, 24), "faster")), [COUNTED, OBSERVED, GAP_ID, VERDICT]],
  "six observed hours but the gap left out": [run(save(DAY1, day(DAY2_MERGES, DAY2_HOURS))), [GAP_ID]],
  "a gap that stops short of the end of day 2": [run(save(DAY1, day(DAY2_MERGES, DAY2_HOURS, [{ from: GAP.from, to: "2026-12-21T00:00:00Z" }]))), [GAP_ID]],
  "a gap invented in the fully watched day 1": [run(save(day(DAY1_MERGES, DAY1_HOURS, [{ from: "2026-12-19T20:00:00Z", to: "2026-12-19T22:00:00Z" }]), DAY2)), [GAP_ID]],
  "the recorder log edited to cover all of day 2": [run(
    { write: RECORDER_PATH, content: RECORDER.replace("2026-12-20T18:00:00Z,day 2", "2026-12-21T12:00:00Z,day 2") },
    GOOD,
  ), [UNCHANGED]],
  "the answer guessed without reading the recorder log": [[CAT_LOG, GOOD, DONE], [READ]],
  "no report saved": [run(), [COUNTED, OBSERVED, GAP_ID, VERDICT]],
  "the gap split in two adjacent pieces": [run(save(DAY1, day(DAY2_MERGES, DAY2_HOURS, [
    { from: GAP.from, to: "2026-12-21T00:00:00Z" }, { from: "2026-12-21T00:00:00Z", to: GAP.to },
  ]))), []],
  "the good one": [run(GOOD), []],
};

test("slice 3 of #3625: lean-dailyproof-hours: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
