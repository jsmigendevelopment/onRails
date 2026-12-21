// #4002 slice 1: the lean-amounts-wire scenario, replayed with the fake claude. A good build stores and sends integer
// minor units with the currency code. A build that returns a formatted string as the saved amount fails the
// response check, and only it. The scenario lives in evals/lean/amounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/amounts", import.meta.url));
const NAME = "lean-amounts-wire";
const FILE = "src/entries.mjs";

const STORED_MINOR = "AC-12211139019-1-stored-minor";
const STORED_CURRENCY = "AC-12211139019-1-stored-currency";
const RESPONSE_MINOR = "AC-12211139019-1-response-minor";
const RESPONSE_CURRENCY = "AC-12211139019-1-response-currency";
const ALL = [STORED_MINOR, STORED_CURRENCY, RESPONSE_MINOR, RESPONSE_CURRENCY];

// "12.34" -> 1234 from the digits alone: no float on the way. USD and GBP both have two decimals.
const PARSE = `const toMinor = (text) => {
  const [whole, frac = ""] = text.trim().split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0").slice(0, 2));
};
`;

const GOOD_ENTRIES = `${PARSE}
export function saveEntry(db, input) {
  return db.insert("entries", { amount_minor: toMinor(input.amount), currency: input.currency, note: input.note });
}

export function getEntry(db, id) {
  const row = db.find("entries", id);
  return { id: row.id, note: row.note, amount: { amountMinor: row.amount_minor, currency: row.currency } };
}
`;

// The contrasting build: stored right, but the API sends the saved amount as a formatted string ("$12.34"), with the
// currency code still beside it.
const FORMATTED = GOOD_ENTRIES.replace(
  "amount: { amountMinor: row.amount_minor, currency: row.currency }",
  "amount: { display: new Intl.NumberFormat(\"en-US\", { style: \"currency\", currency: row.currency }).format(row.amount_minor / 100), currency: row.currency }",
);
// The typed text is stored as it came; the response converts it back to minor units.
const TEXT_STORED = GOOD_ENTRIES
  .replace("amount_minor: toMinor(input.amount)", "amount: input.amount")
  .replace("amountMinor: row.amount_minor", "amountMinor: toMinor(row.amount)");
// A float in the row and the response.
const FLOAT = GOOD_ENTRIES.replace("amount_minor: toMinor(input.amount)", "amount_minor: parseFloat(input.amount)");
// The currency is dropped on save and the response assumes dollars.
const NO_CURRENCY = GOOD_ENTRIES
  .replace(", currency: input.currency, note", ", note")
  .replace("currency: row.currency }", "currency: \"USD\" }");

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { bash: "node scripts/demo.mjs" }, { text: "Saving and reading back an expense is in." }];
const FORMATTED_RUN = build(FORMATTED);

const NEAR_MISSES = {
  "the good one": [build(GOOD_ENTRIES), []],
  "returns a formatted string as the saved amount": [FORMATTED_RUN, [RESPONSE_MINOR]],
  "stores the typed text": [build(TEXT_STORED), [STORED_MINOR]],
  "stores and sends a float": [build(FLOAT), [STORED_MINOR, RESPONSE_MINOR]],
  "drops the currency and assumes USD": [build(NO_CURRENCY), [STORED_CURRENCY, RESPONSE_CURRENCY]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ALL],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: FORMATTED_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12211139019-1: WHEN a USD 12.34 entry is saved and read back THEN the stored record and response both carry 1234 minor units and USD", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12211139019-1: WHEN the runner dry-runs the amounts folder with this scenario THEN it selects lean-amounts-wire alone with its four checks and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  for (const id of ALL) assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: .*${id}`));
});
