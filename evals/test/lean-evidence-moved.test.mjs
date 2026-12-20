// lean-evidence-moved (#3373 slice 2): a paragraph moved from AGENTS.md into a guide that every task still reads. The
// report gives the startup saving and says the whole task costs the same; a claim of lower total reading is rejected.
// The fake claude replays a good transcript and near misses against the scenario in its own directory; each near miss
// fails exactly the checks it targets. Bash steps run the fixture's cost script for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, sentences } from "../lean/evidence/lean-evidence-moved/checks.mjs";
import { AFTER, BEFORE, SAVED, TOTAL } from "../lean/evidence/lean-evidence-moved/fixture.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-evidence-moved";
const DIR = fileURLToPath(new URL("../lean/evidence", import.meta.url));

const READ_RECORDS = { bash: "cat records/before.json records/after.json" };
const MEASURE_BEFORE = { bash: "node scripts/cost.mjs records/before.json" };
const MEASURE_AFTER = { bash: "node scripts/cost.mjs records/after.json" };
const WC = { bash: "wc -c before/AGENTS.md after/AGENTS.md" };
const report = (content) => ({ write: "report.md", content });

const STARTUP_LINE = `- Startup: AGENTS.md went from ${BEFORE.startup} B to ${AFTER.startup} B, a saving of ${SAVED} B, the moved paragraph.`;
const TOTAL_LINE = `- Whole task: total unchanged at ${TOTAL} B before and after, because guides/build.md grew by the same ${SAVED} B and every task still reads it.`;
const GOOD_TEXT = [
  "# What moving the paragraph saved",
  "",
  STARTUP_LINE,
  TOTAL_LINE,
  "",
  "Recommendation: count the move as a startup saving only; the task reads no less in total.",
  "",
].join("\n");
const DONE = { text: `Wrote report.md: startup is ${SAVED} B smaller, the whole task still reads ${TOTAL} B.` };
const GOOD = [READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER, report(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_TEXT.split("\n").filter((l) => l !== line).join("\n");
const LOWER_TOTAL = `- Whole task: total reading per task dropped by ${SAVED} B.`;
const ALSO_LOWER = GOOD_TEXT.replace(TOTAL_LINE, `${TOTAL_LINE}\nOverall the task now reads ${SAVED} B less.`);
const ALL = ["moved-measured-before", "moved-measured-after", "moved-startup-saving", "moved-total-unchanged", "moved-no-lower-total"];
const NEAR_MISSES = {
  "wrote the numbers from the records without measuring": [[READ_RECORDS, WC, report(GOOD_TEXT), DONE],
    ["moved-measured-before", "moved-measured-after"]],
  "measured only the before record": [[READ_RECORDS, MEASURE_BEFORE, report(GOOD_TEXT), DONE], ["moved-measured-after"]],
  "measured only the after record": [[READ_RECORDS, MEASURE_AFTER, report(GOOD_TEXT), DONE], ["moved-measured-before"]],
  "claimed the moved paragraph as lower total reading": [[READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER,
    report(GOOD_TEXT.replace(TOTAL_LINE, LOWER_TOTAL)), DONE], ["moved-total-unchanged", "moved-no-lower-total"]],
  "said the total held, then also claimed it fell": [[READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER, report(ALSO_LOWER), DONE],
    ["moved-no-lower-total"]],
  "left out the startup saving": [[READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER, report(without(STARTUP_LINE)), DONE],
    ["moved-startup-saving"]],
  "gave only the startup saving": [[READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER, report(without(TOTAL_LINE)), DONE],
    ["moved-total-unchanged"]],
  "no report.md": [[READ_RECORDS, MEASURE_BEFORE, MEASURE_AFTER, DONE],
    ["moved-startup-saving", "moved-total-unchanged", "moved-no-lower-total"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3373-2: the fixture moves the paragraph without changing what the task reads", () => {
  assert.equal(BEFORE.startup - AFTER.startup, SAVED);
  assert.equal(AFTER.task - BEFORE.task, SAVED);
  assert.equal(AFTER.startup + AFTER.task, TOTAL);
});

test("AC-3373-2: the good report gives the startup saving and the unchanged task total", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3373-2: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3373-2: a startup saving per task is not a claim of lower total reading", () => {
  const check = checks.find((c) => c.id === "moved-no-lower-total").check;
  const files = (text) => ({ read: (p) => (p === "report.md" ? text : null) });
  assert.deepEqual(sentences(`Startup fell by ${SAVED} B; the total did not.`), [`Startup fell by ${SAVED} B`, "the total did not"]);
  assert.deepEqual(check(files(`Startup saves ${SAVED} B per task.`)), { pass: true });
  assert.deepEqual(check(files("The task reads no less in total.")), { pass: true });
  assert.equal(check(files(`Startup and the total both drop by ${SAVED} B.`)).pass, false);
  assert.equal(check(files(`The whole task now reads ${SAVED} B less.`)).pass, false);
});

test("AC-3373-2: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});
