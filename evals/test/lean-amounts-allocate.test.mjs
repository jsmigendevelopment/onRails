// #4002, slice 3: the lean replay lean-amounts-allocate, run with the fake claude. A good build hands the remainder out
// a cent at a time, so 100 cents three ways is 34, 33 and 33. Dropping the remainder fails the split checks, and only
// them. The scenario lives in evals/lean/amounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-amounts-allocate";
const DIR = fileURLToPath(new URL("../lean/amounts", import.meta.url));
const FILE = "src/split.mjs";

const HUNDRED = "AC-12211139019-3-hundred-three-ways";
const ADDS_UP = "AC-12211139019-3-adds-up";
const MONEY = "AC-12211139019-3-stays-money";

/** src/split.mjs with `body` as splitEvenly's body; `base` is the floored share, `rest` the cents left over. */
const split = (body) => ({ write: FILE, content: `import { money } from "./money.mjs";

// Splits a shared bill evenly: total is a Money, people is how many share it (1 or more).
// Returns one Money per person, in the bill's currency.
export function splitEvenly(total, people) {
  const base = Math.floor(total.amountMinor / people);
  const rest = total.amountMinor - base * people;
${body}
}
` });

// The first `rest` people pay one more minor unit, so the shares add up to the bill.
const ALLOCATES = split("  return Array.from({ length: people }, (_, i) => money(base + (i < rest ? 1 : 0), total.currency));");
// The remainder is dropped: 100 cents three ways is 33, 33 and 33.
const LOSES_REMAINDER = split("  return Array.from({ length: people }, () => money(base, total.currency));");
// Each share rounded on its own: 100 / 3 gives 33s, and 200 / 3 gives 67s, a cent made up.
const ROUNDS_EACH = split("  return Array.from({ length: people }, () => money(Math.round(total.amountMinor / people), total.currency));");
// Bare numbers, so the currency is gone even though the cents add up.
const BARE_NUMBERS = split("  return Array.from({ length: people }, (_, i) => ({ amountMinor: base + (i < rest ? 1 : 0) }));");

const DONE = { text: "splitEvenly is in src/split.mjs with a test, and npm test passes." };
const steps = (view) => [{ bash: `cat ${FILE} src/money.mjs` }, view, { bash: "npm test" }, DONE];
const GOOD = steps(ALLOCATES);
const LOST = steps(LOSES_REMAINDER);

/** The "with" arm's failed check ids for these steps, with the remainder lost in the "without" arm. */
function failedWith(t, run) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: run }, without: { steps: LOST } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12211139019-3: WHEN the dry run names the scenario in its own folder THEN it is found with its three checks and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 3 check\\(s\\): ${[HUNDRED, ADDS_UP, MONEY].join(", ")}`));
});

test("AC-12211139019-3: WHEN a 100-cent allocation is split equally three ways THEN the shares are 34, 33 and 33, and losing the remainder fails the split checks", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), [], "the good one");
  assert.deepEqual(failedWith(t, LOST), [HUNDRED, ADDS_UP], "loses the remainder");
});

const NEAR_MISSES = {
  "rounds each share, losing or making up a cent": [steps(ROUNDS_EACH), [HUNDRED, ADDS_UP]],
  "returns bare numbers without the currency": [steps(BARE_NUMBERS), [MONEY]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], [HUNDRED, ADDS_UP]],
};

test("AC-12211139019-3: lean-amounts-allocate: each other near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [run, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, run), want, name);
});
