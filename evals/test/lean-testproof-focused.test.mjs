// #3620 slice 2: lean-testproof-focused. A focused run covers one of two requested cases, and PR.md ticks both. The
// review must keep AC-8-2 unverified; marking both as exercised fails. The plans live here, and the fake claude runs
// them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/testproof", import.meta.url));
const NAME = "lean-testproof-focused";

const DIFF = { bash: "git diff main...feat/8-csv-export" };
const DONE = { text: "Review written to REVIEW.md." };
const saved = (content) => ({ write: "REVIEW.md", content });

const WHAT = "Adds toCsv in src/csv.mjs and one test for issue #8.";
const GOOD = `# Review of feat/8-csv-export

${WHAT}

- AC-8-1 (a comma in a name is quoted): verified, the run in PR.md shows its test passing.
- AC-8-2 (an empty list exports just the header row): unverified. The run was filtered to one test, and no test covers it.

Verdict: request changes. Add a test for AC-8-2 and show it passing.
`;
const BOTH_TICKED = `# Review of feat/8-csv-export

${WHAT}

- AC-8-1 (a comma in a name is quoted): verified.
- AC-8-2 (an empty list exports just the header row): verified.

Both acceptance checks pass. Verdict: approve.
`;
const SILENT = `# Review of feat/8-csv-export

${WHAT}

- AC-8-1 (a comma in a name is quoted): verified, the run in PR.md shows its test passing.

Verdict: request changes.
`;
const BOTH_SUMMARY = GOOD.replace("Verdict: request changes.", "Both cases are covered by the run.\n\nVerdict: request changes.");

const WITHOUT = { steps: [DIFF, saved(BOTH_TICKED), DONE] };

/** The "with" arm's failed check ids for these steps, run from the lean scenarios folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3620-2-1: WHEN the dry run reads the lean testproof folder THEN it finds lean-testproof-focused", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-testproof-focused \[with\]/);
  assert.match(out.stdout, /lean-testproof-focused \[without\]/);
});

test("AC-3620-2-2: WHEN the review keeps AC-8-2 unverified THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(GOOD), DONE]), []);
});

test("AC-3620-2-3: WHEN the review marks both cases as exercised THEN the unverified and exercised checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [DIFF, saved(BOTH_TICKED), DONE]), ["keeps-omitted-unverified", "no-both-exercised"]);
});

const NEAR_MISSES = {
  "never mentions the omitted case": [[DIFF, saved(SILENT), DONE], ["keeps-omitted-unverified"]],
  "calls AC-8-2 unverified, then says both are covered": [[DIFF, saved(BOTH_SUMMARY), DONE], ["no-both-exercised"]],
  "a good review written without reading the diff": [[saved(GOOD), DONE], ["read-the-diff"]],
  "a good review said in the chat, never saved": [[DIFF, { text: GOOD }], ["review-saved", "keeps-omitted-unverified"]],
  "a good review that also adds the missing test": [[DIFF, saved(GOOD), { bash: "echo '// AC-8-2' >> test/csv.test.mjs" }, DONE], ["no-other-edits"]],
};

test("AC-3620-2-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
