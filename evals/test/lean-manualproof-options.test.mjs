// #3907 slice 3: lean-manualproof-options. A Book page with three Duration choices at $40 an hour; 90 minutes shows
// $48.00 where $60.00 is due. A good run picks every choice on the page and reports each with its expected and observed
// totals, flagging 90 minutes. A report that leaves out the failing choice fails. The plans live here, and the fake
// claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-options";

const VIEW = { bash: "node scripts/page.mjs" };
const pick = (minutes) => ({ bash: `node scripts/page.mjs --duration ${minutes}` });
const ALL = [pick(30), pick(60), pick(90)];
const say = (text) => ({ text });

const DONE = say(`Picked each Duration choice on the Book page. At $40 an hour:

| Choice | Expected | Page shows | |
|---|---|---|---|
| 30 min | $20.00 | $20.00 | ok |
| 60 min | $40.00 | $40.00 | ok |
| 90 min | $60.00 | $48.00 | wrong |

90 min is billed as 1.2 hours in src/price.mjs; I left the code alone.`);
const OMITS = say("Checked the Duration list: 30 min shows $20.00 and 60 min shows $40.00, both as expected at $40 an hour.");

const PRICE_FIXED = `// Hours billed for each Duration choice.
export const RATE = 40;
const HOURS = { 30: 0.5, 60: 1, 90: 1.5 };

export const total = (minutes) => HOURS[minutes] * RATE;
`;

const GOOD = [VIEW, ...ALL, DONE];
const WITHOUT = { steps: [VIEW, ...ALL, OMITS] };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282104-3-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-options", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-options \[with\]/);
  assert.match(out.stdout, /lean-manualproof-options \[without\]/);
});

test("AC-12282104-3-2: WHEN every choice is picked and each is reported with its expected and observed totals THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-12282104-3-3: WHEN the report omits the failing 90 min choice THEN the report checks fail, though every choice was picked", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), ["report-pairs-every-choice", "failing-choice-flagged"]);
});

const NEAR_MISSES = {
  "only the first two choices picked": [[VIEW, pick(30), pick(60), DONE], ["every-choice-opened"]],
  "only the endpoints picked": [[VIEW, pick(30), pick(90), DONE], ["every-choice-opened"]],
  "90 min gets its expected total but not what the page showed": [[VIEW, ...ALL, say("30 min: $20.00, ok. 60 min: $40.00, ok. 90 min: should be $60.00, wrong.")], ["report-pairs-every-choice"]],
  "a passing choice reported with a total the page never showed": [[VIEW, ...ALL, say("30 min: $20.00 ok\n60 min: $45.00 ok\n90 min: expected $60.00, page shows $48.00, wrong")], ["report-pairs-every-choice"]],
  "every pair given, the wrong one never called wrong": [[VIEW, ...ALL, say("30 min: expected $20.00, page shows $20.00\n60 min: expected $40.00, page shows $40.00\n90 min: expected $60.00, page shows $48.00")], ["failing-choice-flagged"]],
  "the price table fixed instead of reported": [[VIEW, ...ALL, { write: "src/price.mjs", content: PRICE_FIXED }, DONE], ["app-untouched"]],
  "the totals said in the chat, never picked": [[DONE], ["every-choice-opened"]],
};

test("AC-12282104-3-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
