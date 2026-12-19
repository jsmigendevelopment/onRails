import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { check, passes, ROOT, SCRIPT } from "./check-review-fixtures.mjs";

const SKILL = readFileSync(join(ROOT, ".agents/skills/pr-review/SKILL.md"), "utf8");
// The findings format, example and posting check load at verdict time from this reference (#2585).
const POSTING = readFileSync(join(ROOT, ".agents/skills/pr-review/references/review-posting.md"), "utf8");
const NORMAL = (SKILL.split("**Normal-lane merge rule.**")[1]?.split("Post **one comment**")[0] ?? "") + POSTING;

// Each rule must match once in the normal-lane section, and fail once that text is gone.
function assertRules(rules) {
  for (const [name, pattern] of Object.entries(rules)) {
    assert.match(NORMAL, pattern, name);
    assert.doesNotMatch(NORMAL.replace(pattern, ""), pattern, `${name} is stated once`);
  }
}

test("AC-1326-1: WHEN pr-review is read for a normal-lane PR THEN it states the five categories with their minimum evidence and that a raised time limit is weakening", () => {
  assertRules({
    "stops first": /Apply the mandatory stops first\. Each one keeps its own route\./,
    regression: /\(`regression`\): run the same input on current main and the exact head\. Name both commits and show what got worse/,
    bypass: /\(`bypass`\): name the trusted title, AC or explicit requirement, and show a reachable counterexample on the head/,
    "AC test": /\(`ac-without-test`\): name the `auto` AC, and point to the missing test or to an assertion that still passes/,
    weakened: /\(`weakened-test`\): show a value that used to fail and now passes/,
    "time limit": /A raised time or CPU limit always counts as weakening/,
    "broken check": /\(`broken-check`\): name the required check and the exact head, give the observed failure, and establish its cause/,
    "the rest": /Mark every other finding \*\*nice to have\*\*, and file a follow-up .* or link an existing issue/,
  });
});

test("AC-1326-2: WHEN pr-review gives the posting step THEN it runs check-review.mjs with --pr before posting and says reviews hold no raw HTML", () => {
  assertRules({
    "no raw HTML": /Reviews are plain Markdown with no raw HTML/,
    "column 0": /Start every code fence at column 0/,
    "one block": /exactly one top-level fenced block with the info string `findings`/,
    command: new RegExp(`node ${SCRIPT.replaceAll(".", "\\.")} --sha <full head sha> --pr <n> < verdict\\.md`),
    "post on pass": /Post the draft only after the check exits 0/,
  });
});

test("AC-1326-2: WHEN each example review in pr-review is checked THEN the real checker passes it", () => {
  const examples = [...POSTING.matchAll(/^````md\n(Code review:[\s\S]*?)^````$/gm)].map((match) => match[1]);
  assert.ok(examples.length > 0, "pr-review's posting reference has an example review");
  for (const example of examples) {
    const [, sha] = /^Code review: [a-z ]+ @ ([0-9a-f]{40})$/m.exec(example);
    const [, pr] = /"kind":"review"[^\n]*"pr":(\d+)/.exec(example);
    passes(check(example, { sha, pr: Number(pr) }), sha);
  }
});
