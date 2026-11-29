// #633: `coordinate` said "a new commit needs a new run", but `insights.mjs carry` carries a review across a clean
// merge of main (#333, #478). Checks are not carried. The wording must match the code and stay as narrow: a
// hand-fixed conflict or any other new commit still needs a new review. The README half is lane Sol's (#755).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const lineWith = (text, start) => text.split("\n").find((line) => line.includes(start)) ?? "";

test("AC-633-2: WHEN the coordinate merge line is read THEN checks are never carried, a clean merge of main carries the review and any other new commit needs a new review", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  const line = lineWith(coordinate, "Merge only on a `Checks: pass @ <sha>` comment for the exact head.");
  assert.doesNotMatch(coordinate, /A new commit needs a new run\./, "the blanket line is gone");
  assert.match(line, /Checks are never carried: every new head, a clean merge of main included, needs a new run/);
  assert.match(line, /a clean merge of main that step 7's `carry` proves carries the reviewed head's review/);
  assert.match(line, /any other new commit \(a commit of the branch's own, a hand-fixed conflict\) needs a new review/);
  assert.match(line, /\*\*Done when\*\* that comment names the head sha/);
});
