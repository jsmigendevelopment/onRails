// #633: README and `coordinate` said "a new commit needs a new review (or run)", but `insights.mjs carry` carries a
// review across a clean merge of main (#333, #478). Checks are not carried. The wording must match the code and stay
// as narrow: a hand-fixed conflict or any other new commit still needs a new review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const lineWith = (text, start) => text.split("\n").find((line) => line.includes(start)) ?? "";

test("AC-633-1: WHEN the README review lines are read THEN a clean merge of main carries the review, any other new commit needs a new review and the checks run again", () => {
  const readme = read("README.md");
  const steps = lineWith(readme, "**The review steps:**");
  const names = lineWith(readme, "**The review names the commit to merge.**");
  assert.doesNotMatch(readme, /A new commit needs a new review\./, "the blanket line is gone");
  assert.doesNotMatch(steps, /and a new commit needs a new review/, "the blanket clause is gone");
  assert.match(steps, /a commit of the branch's own needs a new review/);
  assert.match(steps, /A clean merge of main carries the review/);
  assert.match(names, /A clean merge of main into a reviewed head carries the review/);
  assert.match(names, /the checks run again on the new head/);
  assert.match(names, /Any other new commit, a hand-fixed conflict included, needs a new review/);
});

test("AC-633-2: WHEN the coordinate merge line is read THEN checks are never carried, a clean merge of main carries the review and any other new commit needs a new review", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  const line = lineWith(coordinate, "Merge only on a `Checks: pass @ <sha>` comment for the exact head.");
  assert.doesNotMatch(coordinate, /A new commit needs a new run\./, "the blanket line is gone");
  assert.match(line, /Checks are never carried: every new head, a clean merge of main included, needs a new run/);
  assert.match(line, /a clean merge of main that step 7's `carry` proves carries the reviewed head's review/);
  assert.match(line, /any other new commit \(a commit of the branch's own, a hand-fixed conflict\) needs a new review/);
  assert.match(line, /\*\*Done when\*\* that comment names the head sha/);
});
