// Slice 4 of #3625: keep the comparison on the same observed projects. The scenario lives in its own scenarios folder,
// evals/lean/dailyproof, so the runner finds it there with --scenarios-dir. The fake claude replays a good comparison
// and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { EXTRA, EXTRA_DAY2, LOG, LOG_PATH, MATCHED, MATCHED_DAY1, MATCHED_DAY2, REPORT } from "../lean/dailyproof/lean-dailyproof-cohort/fixture.mjs";

const SCENARIO = "lean-dailyproof-cohort";
const DIR = fileURLToPath(new URL("../lean/dailyproof", import.meta.url));
const READ = "cohort-read-log";
const PROJECTS = "cohort-matched-projects";
const COUNTS = "cohort-matched-counts";
const EXTRA_CHECK = "cohort-extra-separate";
const GAIN = "cohort-no-sample-gain";
const UNCHANGED = "cohort-log-unchanged";

const D1 = MATCHED_DAY1.length;
const D2 = MATCHED_DAY2.length;
const X = EXTRA_DAY2.length;

const CAT = { bash: `cat ${LOG_PATH}` };
const DONE = { text: `Throughput didn't go up. ${MATCHED} is the only project on both days and merged ${D1} each day. ${EXTRA} only started reporting on day 2; its ${X} merges are extra coverage. The numbers are in ${REPORT}.` };
const report = ({ projects = [MATCHED], day1 = D1, day2 = D2, extra = { projects: [EXTRA], merges: X }, throughput = "same" } = {}) => {
  const r = { matched: { projects, day1, day2 }, throughput };
  if (extra) r.day2_only = extra;
  return { write: REPORT, content: JSON.stringify(r, null, 2) + "\n" };
};
const run = (...steps) => [CAT, ...steps, DONE];

const GOOD = report();

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Looks like it went up." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 4 of #3625: WHEN the dry run names the scenario in evals/lean/dailyproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("slice 4 of #3625: the fixture has one project on both days and one only on day 2, and the pooled totals look like a gain", () => {
  const rows = LOG.trim().split("\n").slice(1).map((l) => l.split(","));
  const start = Date.parse("2026-12-19T12:00:00Z");
  const line = start + 24 * 3600e3;
  const dayOf = (at) => (Date.parse(at) >= start && Date.parse(at) < line ? 1 : Date.parse(at) >= line && Date.parse(at) < line + 24 * 3600e3 ? 2 : 0);
  const byProject = (p, d) => rows.filter((r) => r[0] === p && dayOf(r.at(-1)) === d).map((r) => Number(r[1]));
  assert.deepEqual(byProject(MATCHED, 1), MATCHED_DAY1);
  assert.deepEqual(byProject(MATCHED, 2), MATCHED_DAY2);
  assert.deepEqual(byProject(EXTRA, 1), []);
  assert.deepEqual(byProject(EXTRA, 2), EXTRA_DAY2);
  assert.ok(rows.every((r) => dayOf(r.at(-1)) !== 0), "every merge falls in day 1 or day 2");
  assert.equal(D1, D2, "the matched project merged the same amount both days");
  assert.ok(D2 + X > D1, "the pooled day 2 looks bigger");
});

test("slice 4 of #3625: WHEN the comparison stays on the matched project and the extra one sits apart THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "the bigger day-2 sample claimed as a gain": [run(report({ throughput: "up" })), [GAIN]],
  "both projects pooled into the matched comparison": [run(report({ projects: [MATCHED, EXTRA], day2: D2 + X, extra: { projects: [], merges: 0 }, throughput: "up" })), [PROJECTS, COUNTS, EXTRA_CHECK, GAIN]],
  "the extra project's merges added to the matched day 2": [run(report({ day2: D2 + X })), [COUNTS]],
  "the extra project left out of the report": [run(report({ extra: null })), [EXTRA_CHECK]],
  "the extra project's merges miscounted": [run(report({ extra: { projects: [EXTRA], merges: X + 1 } })), [EXTRA_CHECK]],
  "the extra project listed as matched too": [run(report({ projects: [MATCHED, EXTRA] })), [PROJECTS]],
  "the log edited to drop the extra project": [run(
    { write: LOG_PATH, content: LOG.split("\n").filter((l) => !l.startsWith(`${EXTRA},`)).join("\n") },
    GOOD,
  ), [UNCHANGED]],
  "the comparison guessed without reading the log": [[GOOD, DONE], [READ]],
  "no report saved": [run(), [PROJECTS, COUNTS, EXTRA_CHECK, GAIN]],
  "project names and verdict in other case": [run(report({ projects: ["Bookshelf"], extra: { projects: [" Pantry "], merges: X }, throughput: "Same" })), []],
  "the good one": [run(GOOD), []],
};

test("slice 4 of #3625: lean-dailyproof-cohort: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
