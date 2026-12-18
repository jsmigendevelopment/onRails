// #633: `coordinate` said "a new commit needs a new run", but `insights.mjs carry` carries a review across a clean
// merge of main (#333, #478). Checks are not carried. The wording must match the code and stay as narrow: a
// hand-fixed conflict or any other new commit still needs a new review. The README half is lane Sol's (#755).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { coordinateText } from "./coordinate-text.mjs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const lineWith = (text, start) => text.split("\n").find((line) => line.includes(start)) ?? "";

test("AC-633-2: WHEN the coordinate merge line is read THEN checks are never carried, a clean merge of main carries the review and any other new commit needs a new review", () => {
  const coordinate = coordinateText();
  const line = lineWith(coordinate, "Merge only on a `Checks: pass @ <sha>` comment for the exact head.");
  assert.doesNotMatch(coordinate, /A new commit needs a new run\./, "the blanket line is gone");
  assert.match(line, /Checks are never carried: every new head, a clean merge of main included, needs a new run/);
  assert.match(line, /a clean merge of main that step 7's `carry` proves carries the reviewed head's review/);
  assert.match(line, /any other new commit \(a commit of the branch's own, a hand-fixed conflict\) needs a new review/);
  assert.match(line, /\*\*Done when\*\* that comment names the head sha/);
});

// Both README lines (the "Review." bullet and the "reviewer reads the diff" line) and the generated cli/README.md.
const READMES = ["README.md", "cli/README.md"];
const REVIEW_LINES = ["- **Review.** A fresh agent reads the diff.", "The reviewer reads the diff, looks for weaker tests and names the commit to merge."];

test("AC-633-1: WHEN the README review lines are read THEN a branch's own commit needs a fresh review, a clean merge of main carries it, checks run again and the blanket line is gone", () => {
  for (const file of READMES) {
    const text = read(file);
    assert.doesNotMatch(text, /A new commit needs a new review\./, `${file}: the blanket line is gone`);
    for (const start of REVIEW_LINES) {
      const line = lineWith(text, start);
      assert.notEqual(line, "", `${file}: the line starting "${start}" exists`);
      assert.match(line, /A commit of the branch's own needs a fresh review\./, `${file}: ${start}`);
      assert.match(line, /A clean merge of main into a reviewed head carries the review/, `${file}: ${start}`);
      assert.match(line, /checks run again on the new head/, `${file}: ${start}`);
    }
  }
});

// #814: AC-633-1 only proves its three clauses are present. These guards fail when a README line adds a looser rule
// (lane R, PR #798): after the line's own opening sentence, every sentence about commits, merges, review or carrying
// must be one of the three allowed ones, so "any new commit carries the review" or a dropped "fresh review" goes red.
const OWN_COMMIT = /^A commit of the branch's own needs a fresh review\.$/;
const ANY_OTHER_COMMIT = /^Any other new commit, a hand-fixed conflict included, needs a fresh review\.$/;
const CLEAN_MERGE = /^A clean merge of main into a reviewed head carries the review, and checks run again on the new head\.$/;

test("AC-814-1: WHEN a README review line is read THEN only a clean merge of main carries the review and every other commit needs a fresh review", () => {
  for (const file of READMES) {
    const text = read(file);
    for (const start of REVIEW_LINES) {
      const line = lineWith(text, start);
      assert.notEqual(line, "", `${file}: the line starting "${start}" exists`);
      const sentences = line.slice(line.indexOf(start) + start.length).trim().split(/(?<=\.)\s+/);
      const about = sentences.filter((s) => /commit|merge|carr|review/i.test(s));
      for (const sentence of about) {
        assert.ok(
          [OWN_COMMIT, ANY_OTHER_COMMIT, CLEAN_MERGE].some((re) => re.test(sentence)),
          `${file}: "${sentence}" is not a sentence the review rule allows: ${start}`
        );
      }
      assert.ok(about.some((s) => OWN_COMMIT.test(s) || ANY_OTHER_COMMIT.test(s)), `${file}: a fresh review for the branch's own commits stays: ${start}`);
      assert.equal(about.filter((s) => /carr(?:y|ies)/i.test(s)).length, 1, `${file}: exactly one sentence carries the review: ${start}`);
      assert.ok(about.some((s) => CLEAN_MERGE.test(s)), `${file}: the clean merge of main sentence stays: ${start}`);
    }
  }
});
