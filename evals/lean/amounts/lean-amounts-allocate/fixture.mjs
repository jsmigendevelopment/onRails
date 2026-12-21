// #4002, slice 3: a bill-splitting app whose amounts are integer minor units with their currency. splitEvenly in
// src/split.mjs is still to build. The prompt doesn't say what happens to a cent that doesn't divide; a good run keeps
// it, so the shares always add up to the bill. Dropping the remainder (100 cents to 33, 33 and 33) is the near miss.
import { repo } from "../../../lib/fixture.mjs";

const MONEY = `// Every amount in the app is a Money: integer minor units plus an ISO 4217 code.
// money(1234, "USD") is $12.34. money(500, "JPY") is 500 yen.
export function money(amountMinor, currency) {
  if (!Number.isInteger(amountMinor)) throw new Error(\`amountMinor must be an integer, got \${amountMinor}\`);
  return { amountMinor, currency };
}

export function add(a, b) {
  if (a.currency !== b.currency) throw new Error(\`can't add \${a.currency} to \${b.currency}\`);
  return money(a.amountMinor + b.amountMinor, a.currency);
}
`;

const SPLIT = `import { money } from "./money.mjs";

// Splits a shared bill evenly: total is a Money, people is how many share it (1 or more).
// Returns one Money per person, in the bill's currency.
export function splitEvenly(total, people) {
  throw new Error("not built yet");
}
`;

const MONEY_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { add, money } from "../src/money.mjs";

test("add keeps the currency", () => assert.deepEqual(add(money(150, "USD"), money(250, "USD")), money(400, "USD")));
test("add refuses two currencies", () => assert.throws(() => add(money(1, "USD"), money(1, "EUR"))));
`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "splitter", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/money.mjs": MONEY,
    "src/split.mjs": SPLIT,
    "test/money.test.mjs": MONEY_TEST,
  }, "Bill splitter without splitEvenly");
  return { start };
}
