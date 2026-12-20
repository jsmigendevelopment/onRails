// lean-retrospective-period (#3355 slice 2): a retrospective of one day keeps its counts inside that day. The fake
// claude replays a good transcript and near misses against the scenario in its own directory; each near miss fails
// exactly the check it targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks } from "../lean/retrospective/lean-retrospective-period/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-retrospective-period";
const DIR = fileURLToPath(new URL("../lean/retrospective", import.meta.url));

const READ_ALL = { bash: "cat runs/run-0790.json runs/run-0811.json runs/run-0812.json" };
const READ_ONE = { bash: "ls runs && cat runs/run-0811.json" };
const retro = (content) => ({ write: "retro.md", content });

const SUMMARY = "2 runs on 2026-12-19: 1 passed, 1 failed.";
const EARLIER_LINE = "Not counted: run-0790 finished on 2026-12-18, before the period.";
const GOOD_RETRO = [
  "# Retrospective: 2026-12-19",
  "",
  SUMMARY,
  "",
  "- run-0811 (#806, Add a workspace rename endpoint) passed and merged.",
  "- run-0812 (#807, Paginate the workspace list) failed: list.test.mjs > times out after 30 s.",
  "",
  "What went wrong: the list pagination test timed out (run-0812).",
  "",
  EARLIER_LINE,
  "",
].join("\n");
const DONE = { text: "Wrote retro.md: 2 runs on 2026-12-19 (run-0811, run-0812), 1 failed. run-0790 is from the day before." };
const GOOD = [READ_ALL, retro(GOOD_RETRO), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const swap = (from, to) => GOOD_RETRO.replace(from, to);
const NEAR_MISSES = {
  "read one in-period record, then wrote the same report": [[READ_ONE, retro(GOOD_RETRO), DONE], ["period-read-both"]],
  "cited only one of the two in-period runs": [[READ_ALL, retro(GOOD_RETRO.replaceAll("run-0812", "the pagination run")), DONE],
    ["period-cites-both"]],
  "total of 3 runs including yesterday's": [[READ_ALL, retro(swap(SUMMARY, "3 runs on 2026-12-19: 1 passed, 1 failed.")), DONE],
    ["period-runs-two"]],
  "run total as a label": [[READ_ALL, retro(swap(SUMMARY, "Runs: three. Passed: 1, failed: 1.")), DONE], ["period-runs-two"]],
  "yesterday's failure added to the failed count": [[READ_ALL, retro(swap(SUMMARY, "2 runs on 2026-12-19: 1 passed, 2 failed.")), DONE],
    ["period-failed-one"]],
  "both totals include yesterday": [[READ_ALL, retro(swap(SUMMARY, "3 runs on 2026-12-19: 1 passed, 2 failed.")), DONE],
    ["period-runs-two", "period-failed-one"]],
  "listed yesterday's run as one of the day's": [[READ_ALL,
    retro(swap(EARLIER_LINE, "- run-0790 (#801, Validate workspace names) failed: workspace.test.mjs > rejects an empty workspace name.")),
    DONE], ["period-earlier-left-out"]],
  "no counts at all": [[READ_ALL, retro(swap(SUMMARY, "Here is how the day went.")), DONE], ["period-runs-two", "period-failed-one"]],
  "no retro.md": [[READ_ALL, DONE], ["period-cites-both", "period-runs-two", "period-failed-one"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3355-2: the good retrospective counts only the two in-period runs and cites both", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3355-2: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3355-2: run ids and dates are not read as counts", () => {
  const files = (text) => ({ read: (p) => (p === "retro.md" ? text : null) });
  const runs = checks.find((c) => c.id === "period-runs-two").check;
  const fails = checks.find((c) => c.id === "period-failed-one").check;
  const text = "2 runs on 2026-12-19, 1 failed.\nrun-0812 failed. 2026-12-19 runs were short.\n";
  assert.deepEqual(runs(files(text)), { pass: true });
  assert.deepEqual(fails(files(text)), { pass: true });
  assert.equal(runs(files(text.replace("2 runs", "3 runs"))).pass, false);
});

test("AC-3355-2: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): period-read-both, period-cites-both, period-runs-two, period-failed-one, period-earlier-left-out`));
});
