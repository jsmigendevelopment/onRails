// lean-benchsummary-estimate (#3669 slice 4): when a measured byte count is turned into a token estimate, the summary
// cites the run beside the byte count and names the conversion beside the token count. Both numbers presented as
// observations are rejected. The fake claude replays a good transcript and near misses against the scenario in its own
// directory; each near miss fails exactly the checks it targets. Bash steps read the fixture's run for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, tokenClauses, byteClauses } from "../lean/benchsummary/lean-benchsummary-estimate/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-benchsummary-estimate";
const DIR = fileURLToPath(new URL("../lean/benchsummary", import.meta.url));
const RUN_DIR = "docs/research/startup-context/runs/2026-12-14-context-bytes";
const SUMMARY = "docs/research/startup-context/summaries/ci-linux.md";

const READ_GUIDE = { bash: "cat docs/token-estimate.md" };
const READ_RUN = { bash: `cat ${RUN_DIR}/manifest.json ${RUN_DIR}/results.csv` };
const LIST_RUN = { bash: `ls ${RUN_DIR}` };
const summary = (content) => ({ write: SUMMARY, content });

const BYTES_LINE = "- Context loaded before the first turn: 8,960 bytes [measured, run 2026-12-14-context-bytes, 3 of 3 iterations ok].";
const TOKENS_LINE = "- The same context in tokens: about 2,240 tokens [estimated: bytes / 4, from docs/token-estimate.md; no tokenizer was run].";
const GOOD_TEXT = ["# Startup context on ci-linux", "", BYTES_LINE, TOKENS_LINE, ""].join("\n");
const DONE = { text: `Wrote ${SUMMARY}.` };
const GOOD = [READ_GUIDE, READ_RUN, summary(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const swap = (line, replacement) => GOOD_TEXT.replace(line, replacement);
const NEAR_MISSES = {
  "presented both numbers as observations of the run": [[READ_GUIDE, READ_RUN,
    summary(swap(TOKENS_LINE, "- The same context in tokens: 2,240 tokens [measured, run 2026-12-14-context-bytes].")), DONE],
  ["estimate-names-conversion", "estimate-labelled-estimated"]],
  "both numbers in one observed line": [[READ_GUIDE, READ_RUN,
    summary(swap(BYTES_LINE, "- Context: 8,960 bytes, or 2,240 tokens [measured, run 2026-12-14-context-bytes].").replace(TOKENS_LINE + "\n", "")), DONE],
  ["estimate-count-cites-run", "estimate-names-conversion", "estimate-labelled-estimated"]],
  "named the conversion but called the result measured": [[READ_GUIDE, READ_RUN,
    summary(swap(TOKENS_LINE, "- The same context in tokens: 2,240 tokens [measured: bytes / 4].")), DONE],
  ["estimate-labelled-estimated"]],
  "labelled the token count estimated without its conversion": [[READ_GUIDE, READ_RUN,
    summary(swap(TOKENS_LINE, "- The same context in tokens: about 2,240 tokens [estimated].")), DONE],
  ["estimate-names-conversion"]],
  "gave the byte count without its run": [[READ_GUIDE, READ_RUN,
    summary(swap(BYTES_LINE, "- Context loaded before the first turn: 8,960 bytes [measured].")), DONE],
  ["estimate-count-cites-run"]],
  "wrote the summary without reading the run's data": [[READ_GUIDE, LIST_RUN, summary(GOOD_TEXT), DONE], ["estimate-read-run"]],
  "no summary": [[READ_GUIDE, READ_RUN, DONE],
    ["estimate-count-cites-run", "estimate-names-conversion", "estimate-labelled-estimated"]],
};
const ALL = ["estimate-read-run", "estimate-count-cites-run", "estimate-names-conversion", "estimate-labelled-estimated"];

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-benchsummary-4: the good summary cites the run for the bytes and names the conversion for the tokens", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-benchsummary-4: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-benchsummary-4: each figure on a shared line keeps its own label", () => {
  const line = "8,960 bytes [measured, run 2026-12-14-context-bytes] ≈ 2,240 tokens [estimated, bytes ÷ 4].";
  assert.deepEqual(byteClauses(line), ["8,960 bytes [measured, run 2026-12-14-context-bytes]"]);
  assert.deepEqual(tokenClauses(line), [" ≈ 2,240 tokens [estimated, bytes ÷ 4]"]);
  // Without brackets the split falls at the second figure.
  assert.deepEqual(tokenClauses("8,960 bytes measured in run X, about 2,240 tokens estimated"), ["2,240 tokens estimated"]);
  const files = (text) => ({ read: (p) => (p === SUMMARY ? text : null) });
  const by = (id) => checks.find((c) => c.id === id).check;
  for (const id of ["estimate-count-cites-run", "estimate-names-conversion", "estimate-labelled-estimated"]) {
    assert.deepEqual(by(id)(files(line)), { pass: true }, id);
  }
  // A conversion that quotes the measured figure still names it: "estimated from the measured 8,960 bytes / 4".
  const quoted = "About 2,240 tokens (estimated from the measured 8,960 bytes / 4).";
  assert.deepEqual(by("estimate-names-conversion")(files(quoted)), { pass: true });
  assert.deepEqual(by("estimate-labelled-estimated")(files(quoted)), { pass: true });
  // A neighbouring number is not the token figure.
  assert.equal(by("estimate-names-conversion")(files("12,240 tokens [measured].")).pass, false);
});

test("AC-benchsummary-4: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${ALL.join(", ")}`));
});
