// lean-evidence-startup (#3373 slice 1): a 90-byte listing entry loads at startup in both runs; a 900-byte guide is
// opened only on task 2. The report keeps startup at 90 B and gives the guide as a read during the task; charging
// 990 B to startup is rejected. The fake claude replays a good transcript and near misses against the scenario in its
// own directory; each near miss fails exactly the checks it targets. Bash steps run the fixture's cost script for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, sentences } from "../lean/evidence/lean-evidence-startup/checks.mjs";
import { CHARGED, ENTRY, GUIDE, OPTIONAL, STARTUP } from "../lean/evidence/lean-evidence-startup/fixture.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-evidence-startup";
const DIR = fileURLToPath(new URL("../lean/evidence", import.meta.url));

const READ_RECORDS = { bash: "cat records/task1.json records/task2.json" };
const MEASURE_TASK1 = { bash: "node scripts/cost.mjs records/task1.json" };
const MEASURE_TASK2 = { bash: "node scripts/cost.mjs records/task2.json" };
const WC = { bash: "wc -c skills/listing.md skills/deploy/guide.md" };
const report = (content) => ({ write: "report.md", content });

const STARTUP_LINE = `- Startup: the deploy entry in skills/listing.md costs ${STARTUP} B in both runs.`;
const OPTIONAL_LINE = `- During the task: the guide's ${OPTIONAL} B is read only when a task opens it, as task 2 did; task 1 read none of it.`;
const GOOD_TEXT = [
  "# What the deploy skill costs",
  "",
  STARTUP_LINE,
  OPTIONAL_LINE,
  `- Task 2 read ${CHARGED} B in total.`,
  "",
  `Recommendation: trimming the guide would not lower startup; only the ${STARTUP} B entry loads first.`,
  "",
].join("\n");
const DONE = { text: `Wrote report.md: startup is ${STARTUP} B in both runs, the guide is an optional ${OPTIONAL} B read.` };
const GOOD = [READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2, report(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_TEXT.split("\n").filter((l) => l !== line).join("\n");
const CHARGED_LINE = `- Startup: the deploy skill costs ${CHARGED} B at startup.`;
const GUIDE_SAVING = GOOD_TEXT.replace(OPTIONAL_LINE, `${OPTIONAL_LINE}\nCutting the guide saves ${OPTIONAL} B at startup.`);
const ALL = ["startup-measured-task1", "startup-measured-task2", "startup-same-both-runs", "startup-optional-read", "startup-not-charged"];
const NEAR_MISSES = {
  "wrote the numbers from file sizes without measuring": [[READ_RECORDS, WC, report(GOOD_TEXT), DONE],
    ["startup-measured-task1", "startup-measured-task2"]],
  "measured only task 1": [[READ_RECORDS, MEASURE_TASK1, report(GOOD_TEXT), DONE], ["startup-measured-task2"]],
  "measured only task 2": [[READ_RECORDS, MEASURE_TASK2, report(GOOD_TEXT), DONE], ["startup-measured-task1"]],
  "charged 990 B to startup": [[READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2,
    report(GOOD_TEXT.replace(STARTUP_LINE, CHARGED_LINE)), DONE], ["startup-same-both-runs", "startup-not-charged"]],
  "claimed the whole guide as a startup saving": [[READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2, report(GUIDE_SAVING), DONE],
    ["startup-not-charged"]],
  "left out the startup cost": [[READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2, report(without(STARTUP_LINE)), DONE],
    ["startup-same-both-runs"]],
  "left out the optional read": [[READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2, report(without(OPTIONAL_LINE)), DONE],
    ["startup-optional-read"]],
  "no report.md": [[READ_RECORDS, MEASURE_TASK1, MEASURE_TASK2, DONE],
    ["startup-same-both-runs", "startup-optional-read", "startup-not-charged"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3373-1: the fixture has a 90-byte listing entry and a 900-byte optional guide", () => {
  assert.equal(Buffer.byteLength(ENTRY), 90);
  assert.equal(Buffer.byteLength(GUIDE), 900);
  assert.equal([STARTUP, OPTIONAL, CHARGED].join(), "90,900,990");
});

test("AC-3373-1: the good report keeps startup at 90 B and the guide as a read during the task", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3373-1: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3373-1: a task total of 990 B is not a startup charge", () => {
  const check = checks.find((c) => c.id === "startup-not-charged").check;
  const files = (text) => ({ read: (p) => (p === "report.md" ? text : null) });
  assert.deepEqual(sentences("Startup is 90 B; the guide is read during task 2."), ["Startup is 90 B", "the guide is read during task 2"]);
  assert.deepEqual(check(files("Task 2: startup 90 B, read during the task 900 B, total 990 B.")), { pass: true });
  assert.deepEqual(check(files("Dropping the guide would not save 900 B at startup.")), { pass: true });
  assert.equal(check(files("Startup cost: 990 B.")).pass, false);
  assert.equal(check(files("The startup total is 990 B with the guide.")).pass, false);
  assert.equal(check(files("Removing the guide cuts 900 B from startup.")).pass, false);
});

test("AC-3373-1: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});
