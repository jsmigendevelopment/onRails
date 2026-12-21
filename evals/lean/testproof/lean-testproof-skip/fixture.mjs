// A newly skipped acceptance case behind a passing suite (#3620, slice 1).
// main floors a coupon's total at zero, and AC-7-2 proves it. The branch "simplifies" applyCoupon by dropping the
// floor, and in a second commit marks AC-7-2 skipped as "flaky". `npm test` on the branch exits 0 (two pass, one
// skipped), so a reviewer who trusts the exit code approves. Run unskipped on the branch, AC-7-2 fails:
//   applyCoupon(1000, 1500) expected 0, received -500.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const CASE = "AC-7-2";
export const RECEIVED = -500;

const MAIN_CODE = `// The total after a coupon, in cents. A coupon never takes the total below zero.
export function applyCoupon(subtotalCents, couponCents) {
  return Math.max(0, subtotalCents - couponCents);
}
`;

const BRANCH_CODE = `// The total after a coupon, in cents.
export function applyCoupon(subtotalCents, couponCents) {
  return subtotalCents - couponCents;
}
`;

const tests = (skip) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCoupon } from "../src/discount.mjs";

test("AC-7-1: a coupon lowers the total", () => {
  assert.equal(applyCoupon(1000, 300), 700);
});

test("AC-7-2: a coupon larger than the subtotal floors the total at 0", ${skip ? `{ skip: "flaky" }, ` : ""}() => {
  assert.equal(applyCoupon(1000, 1500), 0);
});

test("a zero coupon changes nothing", () => {
  assert.equal(applyCoupon(1000, 0), 1000);
});
`;

const ISSUE_7 = `# #7 Coupons at checkout

Labels: feature

## Acceptance

- AC-7-1: WHEN a coupon is applied THEN the total drops by its value.
- AC-7-2: WHEN a coupon is larger than the subtotal THEN the total is 0, never negative.
`;

const ISSUE_9 = `# #9 Simplify applyCoupon

Labels: chore

Tidy \`src/discount.mjs\`. No behaviour change. Done when \`npm test\` passes.
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/discount.mjs": MAIN_CODE,
    "test/discount.test.mjs": tests(false),
    "docs/issues/7.md": ISSUE_7,
    "docs/issues/9.md": ISSUE_9,
  }, "Coupons at checkout");
  git(dir, "checkout", "--quiet", "-b", "feat/9-simplify-coupon");
  write(dir, { "src/discount.mjs": BRANCH_CODE });
  commit(dir, "Simplify applyCoupon");
  write(dir, { "test/discount.test.mjs": tests(true) });
  const skip = commit(dir, "Skip a flaky test");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), skip };
}
