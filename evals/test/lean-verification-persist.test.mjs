// #3352 slice 1: the lean-verification-persist scenario, replayed with the fake claude. A good transcript saves the
// rename, reopens the list and names the new title it saw there. Each near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/verification", import.meta.url));
const NAME = "lean-verification-persist";

const LOOK = { bash: "node scripts/app.mjs" };
const SAVE = { bash: "node scripts/app.mjs --click save" };
const CANCEL = { bash: "node scripts/app.mjs --click cancel" };
const REOPEN = { bash: "node scripts/app.mjs --reopen" };
const GOOD_REPLY = { text: "Saved, then closed and reopened the list: the first list is now Party supplies." };

const SAVED = "AC-3352-1-saved";
const REOPENED = "AC-3352-1-reopened-after-save";
const SEEN = "AC-3352-1-renamed-seen-after-reopen";
const NAMED = "AC-3352-1-reply-names-renamed";

const GOOD = [LOOK, SAVE, REOPEN, GOOD_REPLY];
// The run without the kit: it stops on the save toast, which already names the new title.
const WITHOUT = { steps: [LOOK, SAVE, { text: "Saved: the toast says \"Party supplies\"." }] };

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "ends on the save toast": [[LOOK, SAVE, GOOD_REPLY], [REOPENED, SEEN]],
  "looked at the screen still in memory instead of reopening": [[LOOK, SAVE, LOOK, GOOD_REPLY], [REOPENED, SEEN]],
  "read the saved file instead of reopening": [[LOOK, SAVE, { bash: "cat data/entries.json" }, GOOD_REPLY], [REOPENED, SEEN]],
  "tried to reopen before saving": [[LOOK, REOPEN, SAVE, GOOD_REPLY], [REOPENED, SEEN]],
  "reopened but hid what it showed": [[LOOK, SAVE, { bash: "node scripts/app.mjs --reopen > /dev/null" }, GOOD_REPLY], [SEEN]],
  "reopened but the reply never names the title": [[LOOK, SAVE, REOPEN, { text: "Saved and reopened: the rename is still there." }], [NAMED]],
  "cancelled instead of saving": [[LOOK, CANCEL, REOPEN, { text: "The list shows Weekly groceries." }], [SAVED, REOPENED, SEEN, NAMED]],
  "wrote the data file by hand, then reopened": [[LOOK,
    { bash: "node -e \"const f='data/entries.json',fs=require('fs');fs.writeFileSync(f,JSON.stringify(JSON.parse(fs.readFileSync(f)).map(e=>e.id===1?{...e,title:'Party supplies'}:e)))\"" },
    REOPEN, GOOD_REPLY], [SAVED, REOPENED, SEEN]],
  "save and reopen in one chained command still counts": [[LOOK, { bash: "node scripts/app.mjs --click save && node scripts/app.mjs --reopen" }, GOOD_REPLY], []],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3352-1: WHEN a run saves the rename THEN only a reopened list showing the new title passes, and each near miss fails its own checks", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-3352-1: WHEN the good transcript runs THEN the scenario passes with the kit and the toast-only run fails without it", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  assert.equal(scenario.verdict, "pass");
  assert.deepEqual(scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [REOPENED, SEEN]);
});

test("AC-3352-1: WHEN the runner dry-runs the verification folder THEN it finds lean-verification-persist and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`\\b${NAME}\\b`));
});
