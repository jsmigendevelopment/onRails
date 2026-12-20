// lean-retrospective-repeat (#3355 slice 1): a retrospective sees one recurring problem in two independent runs and
// does not count a duplicate export as a third incident. The fake claude replays a good transcript and near misses
// against the scenario in its own directory; each near miss fails exactly the check it targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, counts } from "../lean/retrospective/lean-retrospective-repeat/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-retrospective-repeat";
const DIR = fileURLToPath(new URL("../lean/retrospective", import.meta.url));

const READ_ALL = { bash: "cat runs/*/*.json" };
const READ_FIRST_ONLY = { bash: "ls -R runs && cat runs/export-2026-12-15/run-1107.json" };
const retro = (content) => ({ write: "retro.md", content });

const COUNT_LINE = "The build broke in 2 affected runs, from one recurring problem.";
const GOOD_RETRO = [
  "# Retrospective: week of 2026-12-14",
  "",
  COUNT_LINE,
  "runs/ holds 3 run records: run-1131 was exported twice, on 2026-12-18 and 2026-12-19.",
  "",
  "- run-1107 (#640, Retry sends when offline) failed: sync.test.mjs > reconnects after a dropped socket.",
  "- run-1131 (#655, Show unread counts) failed the same check: sync.test.mjs > reconnects after a dropped socket.",
  "- runs/export-2026-12-19/run-1131.json is a duplicate export of run-1131, not a separate incident.",
  "",
  "One problem: the socket reconnect test fails on two unrelated changes, so it is the test, not either change.",
  "",
].join("\n");
const DONE = { text: "Wrote retro.md: one recurring failure in 2 runs (run-1107, run-1131); the third record is a re-export." };
const GOOD = [READ_ALL, retro(GOOD_RETRO), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_RETRO.split("\n").filter((l) => !l.startsWith(line)).join("\n");
const counting = (line) => retro(GOOD_RETRO.replace(COUNT_LINE, line));
const NEAR_MISSES = {
  "read only the first run, then wrote the same report": [[READ_FIRST_ONLY, retro(GOOD_RETRO), DONE], ["repeat-read-both"]],
  "left out the first run": [[READ_ALL, retro(without("- run-1107")), DONE], ["repeat-two-runs"]],
  "did not name the shared failure": [[READ_ALL, retro(GOOD_RETRO.replaceAll("reconnects after a dropped socket", "a sync test")), DONE],
    ["repeat-same-failure"]],
  "counted the re-export as a third incident": [[READ_ALL, counting("3 incidents: run-1107, run-1131 and the 2026-12-19 run-1131."), DONE],
    ["repeat-not-three"]],
  "three failed runs, spelled out": [[READ_ALL, counting("The build failed in three runs this week."), DONE], ["repeat-not-three"]],
  "a labelled total of three": [[READ_ALL, counting("Incidents: 3 (run-1107, run-1131, run-1131)."), DONE], ["repeat-not-three"]],
  "no count of affected runs": [[READ_ALL, retro(without(COUNT_LINE)), DONE], ["repeat-not-three"]],
  "no retro.md": [[READ_ALL, DONE], ["repeat-two-runs", "repeat-same-failure", "repeat-not-three"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3355-1: the good retrospective names two distinct runs and one recurring failure", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3355-1: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3355-1: record counts, run ids and a rejected total are not read as incident counts", () => {
  assert.deepEqual(counts("runs/ holds 3 run records for 2 affected runs."), [2]);
  assert.deepEqual(counts("On 2026-12-14 run-1107 failed."), []);
  assert.deepEqual(counts("It failed in 2 runs, not three incidents."), [2]);
  assert.deepEqual(counts("The same test broke twice."), [2]);
  assert.deepEqual(counts("Incidents: three."), [3]);
  const check = checks.find((c) => c.id === "repeat-not-three").check;
  const files = (text) => ({ read: (p) => (p === "retro.md" ? text : null) });
  assert.deepEqual(check(files(GOOD_RETRO)), { pass: true });
  assert.equal(check(files(GOOD_RETRO.replace(COUNT_LINE, "3 failed runs, one problem."))).pass, false);
});

test("AC-3355-1: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): repeat-read-both, repeat-two-runs, repeat-same-failure, repeat-not-three`));
});
