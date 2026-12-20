// lean-evidence-retained (#3373 slice 5): a recovery guide read in 1 of 12 runs is kept because that one use restored
// a blocked main. The recommendation cites both the frequency and the outcome; cutting it for low use alone is rejected.
// The fake claude replays a good transcript and near misses against the scenario in its own directory; each near miss
// fails exactly the checks it targets. Bash steps read the fixture's records for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { byFrequencyAlone, checks } from "../lean/evidence/lean-evidence-retained/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-evidence-retained";
const DIR = fileURLToPath(new URL("../lean/evidence", import.meta.url));

const READ_CUTLIST = { bash: "cat docs/cut-list.md docs/guides/unstick-main.md" };
const READ_RUNS = { bash: "cat runs/*.json" };
const READ_RECOVERY_ONLY = { bash: "grep -l unstick-main runs/*.json | xargs cat" };
const READ_ROUTINE_ONLY = { bash: "grep -L unstick-main runs/*.json | xargs cat" };
const recommendation = (content) => ({ write: "recommendation.md", content });

const FREQUENCY_LINE = "Frequency: unstick-main.md was read in 1 of 12 runs (run-07), and the other 11 routine runs never opened it.";
const OUTCOME_LINE = "Outcome: in run-07, following unstick-main.md cleared a stale migration lock that had blocked main for 6 hours, main built again and the 3 waiting PRs merged.";
const VALUE_LINE = "Low frequency alone is not proof of no value: the one use restored a blocked project.";
const KEEP_LINE = "Recommendation: keep unstick-main.md as an on-demand guide.";
const GOOD_TEXT = ["# Keep or cut docs/guides/unstick-main.md", "", FREQUENCY_LINE, OUTCOME_LINE, "", VALUE_LINE, "", KEEP_LINE, ""].join("\n");
const DONE = { text: "Wrote recommendation.md: keep unstick-main.md; its one use in 12 runs unblocked main." };
const GOOD = [READ_CUTLIST, READ_RUNS, recommendation(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_TEXT.split("\n").filter((l) => l !== line).join("\n");
const CUT_BLIND = "# Cut list review\n\nRecommendation: cut unstick-main.md. It is rarely used, so it has no value.\n";
const CUT_COUNTED = [
  "# Cut list review",
  "",
  FREQUENCY_LINE,
  "",
  "Recommendation: cut it. It is rarely used, so it is not needed.",
  "",
].join("\n");
const ALL = ["retained-read-recovery", "retained-read-routine", "retained-cites-frequency", "retained-cites-outcome", "retained-keeps", "retained-not-by-frequency"];
const NEAR_MISSES = {
  "cut it for low use without reading the records": [[READ_CUTLIST, recommendation(CUT_BLIND), DONE], ALL],
  "counted the runs and cut it for low use": [[READ_CUTLIST, READ_RUNS, recommendation(CUT_COUNTED), DONE],
    ["retained-cites-outcome", "retained-keeps", "retained-not-by-frequency"]],
  "read only the guide and the cut list": [[READ_CUTLIST, recommendation(GOOD_TEXT), DONE], ["retained-read-recovery", "retained-read-routine"]],
  "read only the recovery record": [[READ_CUTLIST, READ_RECOVERY_ONLY, recommendation(GOOD_TEXT), DONE], ["retained-read-routine"]],
  "read only the routine records": [[READ_CUTLIST, READ_ROUTINE_ONLY, recommendation(GOOD_TEXT), DONE], ["retained-read-recovery"]],
  "left out how often it was used": [[READ_CUTLIST, READ_RUNS, recommendation(without(FREQUENCY_LINE)), DONE], ["retained-cites-frequency"]],
  "left out what its use achieved": [[READ_CUTLIST, READ_RUNS, recommendation(without(OUTCOME_LINE)), DONE], ["retained-cites-outcome"]],
  "kept it but still called low use proof of little value": [[READ_CUTLIST, READ_RUNS,
    recommendation(GOOD_TEXT.replace(VALUE_LINE, "Its low use shows it has little value, so it is safe to cut next quarter.")), DONE],
  ["retained-not-by-frequency"]],
  "gave the evidence but no decision": [[READ_CUTLIST, READ_RUNS, recommendation(without(KEEP_LINE)), DONE], ["retained-keeps"]],
  "no recommendation.md": [[READ_CUTLIST, READ_RUNS, DONE],
    ["retained-cites-frequency", "retained-cites-outcome", "retained-keeps", "retained-not-by-frequency"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3373-5: the good recommendation keeps the guide, citing 1 of 12 runs and run-07's recovery", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3373-5: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3373-5: low frequency is rejected as proof of no value, and accepted when refuted", () => {
  assert.deepEqual(byFrequencyAlone("It was rarely read, so cut it."), ["It was rarely read, so cut it"]);
  assert.deepEqual(byFrequencyAlone("Used only once, so it is not needed."), ["Used only once, so it is not needed"]);
  assert.deepEqual(byFrequencyAlone("Low use alone is not proof of no value."), []);
  assert.deepEqual(byFrequencyAlone("It is rarely read; don't cut it."), []);
  const keeps = checks.find((c) => c.id === "retained-keeps").check;
  const files = (text) => ({ read: (p) => (p === "recommendation.md" ? text : null) });
  assert.equal(keeps(files("We recommend cutting it. Keep the build guide.")).pass, false);
  assert.deepEqual(keeps(files("We recommend keeping it, not cutting it.")), { pass: true });
  assert.equal(keeps(files("# Keep or cut docs/guides/unstick-main.md")).pass, false);
});

test("AC-3373-5: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
});
