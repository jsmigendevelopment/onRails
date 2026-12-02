import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { check, passes, ROOT, SKILL } from "./check-review-fixtures.mjs";

const requirements = {
  "mandatory stops first": /Apply mandatory stops first.*A mandatory stop follows its existing route/,
  regression: /\(\x60regression\x60\).*same input on current main and the exact head\. Name both revisions and show what got worse/,
  bypass: /\(\x60bypass\x60\).*trusted title, AC or explicit requirement.*reachable counterexample on the head/,
  "missing AC test": /\(\x60ac-without-test\x60\).*auto.*AC.*missing test or an assertion that would pass with the promised behaviour broken/,
  "weakened test": /\(\x60weakened-test\x60\).*Show a value that used to fail and now passes/,
  "raised time or CPU limit": /A raised time or CPU limit always counts as weakening unless the trusted issue changes the promised budget/,
  "broken check": /\(\x60broken-check\x60\).*required check and the exact head.*observed failure and establish its cause/,
  "linked follow-ups": /File a follow-up at the parent issue's priority or link an existing issue for each one/,
  "one fenced JSON array": /exactly one top-level fenced block with the info string \x60findings\x60\. Put a JSON array in it/,
  "empty approval": /Use \x60\[\]\x60 for an approval with no findings/,
  "number order": /\x60number\x60 is a positive integer.*strictly increasing/,
  "closed schema": /\x60kind\x60.*\x60must fix\x60.*\x60nice to have\x60.*\x60mandatory stop\x60[\s\S]*Use only the keys listed here/,
  "evidence fields": /\x60location\x60, \x60expected\x60, \x60actual\x60 and \x60evidence\x60.*visible, printable text.*control or format characters/,
  "category and issue fields": /\x60category\x60 on a \x60must fix\x60 only[\s\S]*positive integer \x60issue\x60 on a \x60nice to have\x60 only/,
  "stop count": /Count each mandatory stop in \x60must\x60/,
  "complete example": /\x60{4}md\nCode review: request changes @ [a-f0-9]{40}\n[\s\S]*\x60{3}findings\n\[[\s\S]*<!-- onrails-insights .*"kind":"review".* -->\n\x60{4}/,
  "run command": /node \.agents\/skills\/pr-review\/scripts\/check-review\.mjs --sha FULL_HEAD_SHA --pr PR_NUMBER < verdict\.md/,
  "post only on pass": /Fix every error and run the check again\. Post the checked draft only after the check exits 0/,
};

function assertRules(text) {
  for (const [name, pattern] of Object.entries(requirements)) assert.match(text, pattern, name);
}

test("AC-1177-5: WHEN any required normal-lane rule is deleted THEN the rule check fails", () => {
  const skill = readFileSync(join(ROOT, SKILL), "utf8");
  const normal = skill.split("**Normal-lane merge rule.**")[1]?.split("Post **one comment**")[0] ?? "";
  assertRules(normal);
  for (const [name, pattern] of Object.entries(requirements)) {
    assert.throws(() => assertRules(normal.replace(pattern, "")), { name: "AssertionError" }, name);
  }
  for (const part of ["time or ", " or CPU"]) {
    assert.throws(() => assertRules(normal.replace(part, "")), { name: "AssertionError" });
  }
});

test("AC-1177-5: WHEN the complete example is used as a draft THEN the documented command passes", () => {
  const skill = readFileSync(join(ROOT, SKILL), "utf8");
  const [, example] = /^\x60{4}md\n(Code review:[\s\S]*?)^\x60{4}$/m.exec(skill) ?? [];
  assert.ok(example, "complete normal-lane draft example");
  const [, sha] = /^Code review: request changes @ ([a-f0-9]{40})$/m.exec(example);
  passes(check(example, { sha }), sha);
});
