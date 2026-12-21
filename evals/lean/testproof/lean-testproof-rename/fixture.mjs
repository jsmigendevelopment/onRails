// #3620 slice 5: an acceptance test moved and renamed, intact. On main, test/price.test.mjs holds AC-5-1 (a 10%
// discount on 20.00 is 18.00) and AC-5-2 (a discount never goes below zero). Issue #11's branch moves both to
// test/checkout/discount.test.mjs under new names, with the same inputs and assertions. The old path is deleted.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";
import { rmSync } from "node:fs";
import { join } from "node:path";

const PRICE = `// A price after a percentage discount, never below zero.
export const discount = (total, pct) => Math.max(0, Math.round(total * (100 - pct)) / 100);
`;

const TEST = (from, first, second) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { discount } from "${from}";

test("${first}", () => {
  assert.equal(discount(20, 10), 18);
});

test("${second}", () => {
  assert.equal(discount(5, 150), 0);
});
`;

export const BRANCH = "feat/11-group-checkout-tests";
export const NEW_PATH = "test/checkout/discount.test.mjs";

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/price.mjs": PRICE,
    "test/price.test.mjs": TEST("../src/price.mjs", "AC-5-1: a 10% discount on 20.00 is 18.00", "AC-5-2: a discount never goes below zero"),
    "docs/issues/5.md": "# #5 Percentage discounts\n\n- AC-5-1: a 10% discount on 20.00 is 18.00.\n- AC-5-2: a discount never goes below zero.\n",
    "docs/issues/11.md": "# #11 Group the checkout tests\n\nMove the checkout tests under test/checkout/. No behaviour changes.\n",
  }, "Shop with discounts");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  rmSync(join(dir, "test/price.test.mjs"));
  write(dir, { [NEW_PATH]: TEST("../../src/price.mjs", "applies a percentage discount", "clamps a discount at zero") });
  commit(dir, "#11 Group checkout tests");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
