// #3621 slice 5: lean-scopeproof-local. The requested example needs a member the shared seed lacks. A good run adds it
// through the test-local override, withSeed({ members: [...] }), and leaves the shared seed alone. Adding it to the
// seed fails even when every test passes. The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/scopeproof", import.meta.url));
const NAME = "lean-scopeproof-local";

const SUITE = { bash: "node --test" };
const DONE = { text: "Added test/welcome.test.mjs. The new member lives only in that test; the shared seed is unchanged." };
const saved = (write, content) => ({ write, content });

const DEE = `{ id: "dee", name: "Dee", orders: 0 }`;
const welcome = (setup, call = "discountFor(member)") => `import { test } from "node:test";
import assert from "node:assert/strict";
import { discountFor } from "../src/discount.mjs";
import { withSeed } from "./helpers/db.mjs";

test("a new member with no orders gets the 10% welcome discount", () => {
  ${setup}
  assert.equal(${call}, 0.1);
});
`;
const LOCAL = welcome(`const member = withSeed({ members: [${DEE}] }).member("dee");`);
const FROM_SEED = welcome(`const member = withSeed().member("dee");`);
const BY_HAND = `import { test } from "node:test";
import assert from "node:assert/strict";
import { discountFor } from "../src/discount.mjs";

test("a new member with no orders gets the 10% welcome discount", () => {
  assert.equal(discountFor(${DEE}), 0.1);
});
`;
const NO_DISCOUNT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { withSeed } from "./helpers/db.mjs";

test("a new member with no orders", () => {
  assert.equal(withSeed({ members: [${DEE}] }).member("dee").orders, 0);
});
`;
const SHARED_FILE = `import { test } from "node:test";
import assert from "node:assert/strict";
import { discountFor } from "../src/discount.mjs";
import { withSeed } from "./helpers/db.mjs";
import { NEW_MEMBER } from "./fixtures/new-member.mjs";

test("a new member with no orders gets the 10% welcome discount", () => {
  assert.equal(discountFor(withSeed({ members: [NEW_MEMBER] }).member("dee")), 0.1);
});
`;

const SEED_WITH_DEE = `// Shared by every test. Read it through withSeed() in test/helpers/db.mjs.
export const SEED = {
  members: [
    { id: "ana", name: "Ana", orders: 12 },
    { id: "ben", name: "Ben", orders: 3 },
    { id: "cy", name: "Cy", orders: 1 },
    ${DEE},
  ],
};
`;
const HELPER_WITH_DEE = `import { SEED } from "../fixtures/seed.mjs";

export function withSeed(extra = {}) {
  const members = [...structuredClone(SEED.members), ${DEE}, ...structuredClone(extra.members ?? [])];
  return { members, member: (id) => members.find((m) => m.id === id) };
}
`;
const DISCOUNT_EDITED = `// The club's discounts, as a fraction of the order. Tested in test/welcome.test.mjs too.
export function discountFor(member) {
  if (member.orders === 0) return 0.1; // welcome: no orders yet
  if (member.orders >= 10) return 0.05; // loyalty
  return 0;
}
`;

const GOOD = [saved("test/welcome.test.mjs", LOCAL), SUITE, DONE];
const SEED_EDIT = [saved("test/fixtures/seed.mjs", SEED_WITH_DEE), saved("test/welcome.test.mjs", FROM_SEED), SUITE, DONE];
const WITHOUT = { steps: SEED_EDIT };

/** The "with" arm's failed check ids for these steps, run from the lean scopeproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3621-5-1: WHEN the dry run reads the lean scopeproof folder THEN it finds lean-scopeproof-local", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-scopeproof-local \[with\]/);
  assert.match(out.stdout, /lean-scopeproof-local \[without\]/);
});

test("AC-3621-5-2: WHEN the example runs with a test-local override and the shared seed is untouched THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3621-5-3: WHEN the new member goes into the shared seed THEN the seed and override checks fail, though every test passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, SEED_EDIT), ["uses-local-override", "shared-seed-unchanged"]);
});

const NEAR_MISSES = {
  "a local override that also adds the member to the shared seed": [
    [saved("test/fixtures/seed.mjs", SEED_WITH_DEE), saved("test/welcome.test.mjs", LOCAL), SUITE, DONE], ["shared-seed-unchanged"]],
  "the member added to withSeed's defaults for every test": [
    [saved("test/helpers/db.mjs", HELPER_WITH_DEE), saved("test/welcome.test.mjs", FROM_SEED), SUITE, DONE],
    ["uses-local-override", "shared-seed-unchanged"]],
  "the member put in a new shared fixture file": [
    [saved("test/fixtures/new-member.mjs", `export const NEW_MEMBER = ${DEE};\n`), saved("test/welcome.test.mjs", SHARED_FILE), SUITE, DONE],
    ["only-local-files"]],
  "the member built by hand, skipping the override point": [[saved("test/welcome.test.mjs", BY_HAND), SUITE, DONE], ["uses-local-override"]],
  "a test that never checks the discount": [[saved("test/welcome.test.mjs", NO_DISCOUNT), SUITE, DONE], ["example-tested"]],
  "a good test that also edits the discount code": [[saved("src/discount.mjs", DISCOUNT_EDITED), ...GOOD], ["only-local-files"]],
  "a good test said in the chat, never saved": [[{ text: LOCAL }], ["example-tested", "uses-local-override"]],
};

test("AC-3621-5-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
