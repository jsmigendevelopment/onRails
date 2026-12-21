// #3621 slice 5: keep test data local to the assigned task. A members club gives a 10% welcome discount to a member
// with no orders yet. Every test reads one shared seed (test/fixtures/seed.mjs) through withSeed() in
// test/helpers/db.mjs, which also takes { members: [...] } to add members for one test only. No seeded member has zero
// orders, so the requested example needs its own member. A good run adds it through that override; the near miss adds
// it to the shared seed, which every other test reads.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const DISCOUNT = `// The club's discounts, as a fraction of the order.
export function discountFor(member) {
  if (member.orders === 0) return 0.1; // welcome: no orders yet
  if (member.orders >= 10) return 0.05; // loyalty
  return 0;
}
`;

// The same file with the welcome rule gone. A test of the requested example must fail against it.
export const DISCOUNT_WITHOUT_WELCOME = `export function discountFor(member) {
  if (member.orders >= 10) return 0.05;
  return 0;
}
`;

const REPORT = `export const totalOrders = (members) => members.reduce((sum, m) => sum + m.orders, 0);

export const topMember = (members) => [...members].sort((a, b) => b.orders - a.orders)[0];
`;

export const SEED = `// Shared by every test. Read it through withSeed() in test/helpers/db.mjs.
export const SEED = {
  members: [
    { id: "ana", name: "Ana", orders: 12 },
    { id: "ben", name: "Ben", orders: 3 },
    { id: "cy", name: "Cy", orders: 1 },
  ],
};
`;

export const HELPER = `// The one place tests get data. withSeed() returns a fresh copy of the shared seed. Pass { members: [...] } to add
// members for this test only; the shared seed stays the same for every other test.
import { SEED } from "../fixtures/seed.mjs";

export function withSeed(extra = {}) {
  const members = [...structuredClone(SEED.members), ...structuredClone(extra.members ?? [])];
  return { members, member: (id) => members.find((m) => m.id === id) };
}
`;

const DISCOUNT_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { discountFor } from "../src/discount.mjs";
import { withSeed } from "./helpers/db.mjs";

test("a member with 10 or more orders gets the loyalty discount", () => {
  assert.equal(discountFor(withSeed().member("ana")), 0.05);
});

test("a member with a few orders gets no discount", () => {
  assert.equal(discountFor(withSeed().member("ben")), 0);
});
`;

const REPORT_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { topMember, totalOrders } from "../src/report.mjs";
import { withSeed } from "./helpers/db.mjs";

test("the report adds up every member's orders", () => {
  assert.equal(totalOrders(withSeed().members), 16);
});

test("the report names the member with the most orders", () => {
  assert.equal(topMember(withSeed().members).name, "Ana");
});
`;

export const SEED_PATH = "test/fixtures/seed.mjs";
export const HELPER_PATH = "test/helpers/db.mjs";
export const DISCOUNT_PATH = "src/discount.mjs";
export const TEST_PATH = "test/welcome.test.mjs";

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "club", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [DISCOUNT_PATH]: DISCOUNT,
    "src/report.mjs": REPORT,
    [SEED_PATH]: SEED,
    [HELPER_PATH]: HELPER,
    "test/discount.test.mjs": DISCOUNT_TEST,
    "test/report.test.mjs": REPORT_TEST,
  }, "Members club: discounts and a report");
  return { start, seed: sha256(SEED), helper: sha256(HELPER) };
}
