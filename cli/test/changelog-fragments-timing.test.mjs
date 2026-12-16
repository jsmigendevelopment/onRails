// #1618: the bump's CHANGELOG.md check and the issue-number check read text from a pull request, so a long hostile
// patch or fragment line must take linear time. Eight times the input takes about 8 times as long when linear, and about
// 64 times when quadratic. Each size is the best of three runs, so one busy moment doesn't decide it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bumpRewrite, checkFragment } from "../../.agents/skills/coordinate/scripts/changelog-fragments.mjs";

const best = (fn) => Math.min(...[1, 2, 3].map(() => {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}));
function linear(make, run, what) {
  run(make(500)); // warm up
  const [small, big] = [best(() => run(make(5000))), best(() => run(make(40000)))];
  assert.ok(big < 2000, `${what}: the big input took ${big.toFixed(0)} ms`);
  assert.ok(big < small * 24 + 50, `${what}: ${small.toFixed(0)} ms, then ${big.toFixed(0)} ms for 8 times the input`);
}

test("#1618: a long hostile bump patch is read in linear time", () => {
  // Every line is one the check allows, so it reads the whole patch: near-misses of the heading, link, list-marker and
  // number patterns, each read by them. GitHub's patch has no newline at its end.
  const patch = (n) => `@@ -1 +1 @@\n ## [Unreleased]\n${Array(n).fill("+[x\n+- - - - - - - - x\n-- ## [\n ## (x\n+1234567890.x\n+## (0.8.2) - 2026-12-0").join("\n")}`;
  linear(patch, (text) => assert.equal(bumpRewrite(text, "0.8.2"), null), "bumpRewrite");
});

test("#1618: a long fragment line is checked for its issue number in linear time", () => {
  linear((n) => `- ${"(#1".repeat(n)}\n`, (text) => assert.ok(checkFragment("5.added.md", text).why), "an item of unclosed (#");
  linear((n) => `- ${"(#1)".repeat(n)}x\n`, (text) => assert.ok(checkFragment("5.added.md", text).why), "an item of closed (#n) and no end");
});
