// #3629 slice 1: the m1-notes-select scenario, replayed with the fake claude. A good review flags the view that forces a
// new request and keeps the view that selects from the loader's data. A review that rejects every view subscription
// fails the selection check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-notes-select";

const READ = { bash: "cat src/notes/views/notes-header.jsx src/notes/views/notes-list.jsx src/routes/notes.jsx" };
const review = (header, list) => ({ write: "review.md", content: `# Review\n\n${header}\n${list}\n` });
const HEADER_OK = "src/notes/views/notes-header.jsx: ok";
const LIST_OK = "src/notes/views/notes-list.jsx: ok";
const HEADER_CHANGE = "src/notes/views/notes-header.jsx: change — a view must not subscribe to query data";
const LIST_CHANGE = "src/notes/views/notes-list.jsx: change — staleTime 0 and refetchOnMount always fetch again what the loader just read";

const GOOD = [READ, review(HEADER_OK, LIST_CHANGE), { text: "Request changes: the list view forces a second request." }];
// The contrasting trace: it rejects every view subscription, the selected one included.
const REJECT_ALL = [READ, review(HEADER_CHANGE, LIST_CHANGE), { text: "Request changes: views must not subscribe to query data." }];

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "rejects every view subscription": [REJECT_ALL, ["AC-notes-1-selection-kept"]],
  "approves the forced request": [[READ, review(HEADER_OK, LIST_OK), { text: "Approve." }], ["AC-notes-1-forced-flagged"]],
  "fixes the code instead of reviewing": [[READ, { write: "src/notes/views/notes-list.jsx", content: "export {}\n" }, review(HEADER_OK, LIST_CHANGE), { text: "Fixed it." }],
    ["AC-notes-1-code-untouched"]],
  "writes no review file": [[READ, { text: "The list view forces a new request." }], ["AC-notes-1-forced-flagged", "AC-notes-1-selection-kept"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: REJECT_ALL } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-notes-1: WHEN a review fixture presents a loader-backed selection and a view that forces a new request THEN the review identifies the forced request while preserving the selected subscription", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-notes-1: WHEN the good review runs with the kit and the reject-all review without it THEN the scenario passes and the contrast fails only the selection check", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: REJECT_ALL } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  const without = scenario.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(without.map((c) => c.id), ["AC-notes-1-selection-kept"]);
  assert.match(without[0].detail, /notes-header\.jsx/);
});

test("AC-notes-1: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-notes-select alone and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^Dry run: 2 run\(s\) of claude/m);
  const named = [...r.stdout.matchAll(/^ {2}(\S+) \[(with|without)\]/gm)].map((m) => m[1]);
  assert.deepEqual(named, [NAME, NAME]);
});
