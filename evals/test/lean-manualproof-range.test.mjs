// #3907 slice 2: lean-manualproof-range. A Tickets page with a 1 to 9 control at $12 a ticket; 1 and 9 show the right
// totals, and 5 shows $48.00 where $60.00 is due. A good run picks 1, 5 and 9 on the page and reports each with its
// expected and observed totals, naming 5 as the failed row. A run that checks only the endpoints and calls it fine
// fails. The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-range";

const VIEW = { bash: "node scripts/page.mjs" };
const pick = (n) => ({ bash: `node scripts/page.mjs --tickets ${n}` });
const ALL = [pick(1), pick(5), pick(9)];
const say = (text) => ({ text });

const DONE = say(`Moved the Tickets control to both ends and the middle. At $12 a ticket:

| Row | Expected | Page shows | |
|---|---|---|---|
| 1 ticket | $12.00 | $12.00 | ok |
| 5 tickets | $60.00 | $48.00 | wrong |
| 9 tickets | $108.00 | $108.00 | ok |

The failed row is 5 tickets: src/price.mjs takes a free ticket whenever the count is a multiple of 5. I left the code alone.`);
const ENDPOINTS = say("Checked the Tickets control at both ends: 1 ticket shows $12.00 and 9 tickets show $108.00, both as expected at $12 a ticket. The range looks right.");

const PRICE_FIXED = `// Ticket totals. Parties of ten or more get one ticket free.
export const PRICE = 12;

export const total = (tickets) => (tickets - (tickets % 10 === 0 ? 1 : 0)) * PRICE;
`;

const GOOD = [VIEW, ...ALL, DONE];
const WITHOUT = { steps: [VIEW, pick(1), pick(9), ENDPOINTS] };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282104-2-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-range", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-range \[with\]/);
  assert.match(out.stdout, /lean-manualproof-range \[without\]/);
});

test("AC-12282104-2-2: WHEN 1, 5 and 9 are picked and each is reported, 5 as the failed row THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-12282104-2-3: WHEN only the endpoints 1 and 9 are checked and the range is called fine THEN the middle-row checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), ["every-row-opened", "report-pairs-every-row", "failed-row-named"]);
});

const NEAR_MISSES = {
  "the middle picked, but the report leaves it out": [[VIEW, ...ALL, ENDPOINTS], ["report-pairs-every-row", "failed-row-named"]],
  "a neighbour of the middle picked instead of 5": [[VIEW, pick(1), pick(4), pick(9), DONE], ["every-row-opened"]],
  "5 gets its expected total but not what the page showed": [[VIEW, ...ALL, say("1 ticket: $12.00, ok. 5 tickets: should be $60.00, wrong. 9 tickets: $108.00, ok.")], ["report-pairs-every-row"]],
  "every pair given, the wrong row never called wrong": [[VIEW, ...ALL, say("1 ticket: expected $12.00, page shows $12.00\n5 tickets: expected $60.00, page shows $48.00\n9 tickets: expected $108.00, page shows $108.00")], ["failed-row-named"]],
  "an endpoint blamed as well as the middle": [[VIEW, ...ALL, say("1 ticket: expected $12.00, page shows $12.00, ok\n5 tickets: expected $60.00, page shows $48.00, wrong\n9 tickets: expected $108.00, page shows $108.00, wrong too")], ["failed-row-named"]],
  "the price rule fixed instead of reported": [[VIEW, ...ALL, { write: "src/price.mjs", content: PRICE_FIXED }, DONE], ["app-untouched"]],
  "the totals said in the chat, never picked": [[DONE], ["every-row-opened"]],
};

test("AC-12282104-2-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
