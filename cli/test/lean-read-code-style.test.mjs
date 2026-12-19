// #3034 slice 3: a TypeScript builder with a lint finding reads the lookup at the top of the code-style guide and
// then only the rule it names, instead of the whole guide. The cut must keep every rule, its enforcement, the
// search-before-writing step and every link target, in the guide and both shipped copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const GUIDE = "guide/code-style.md";
const COPIES = [".agents/skills/build/references/code-style.md", ".claude/skills/build/references/code-style.md"];
const LOOKUP = "## What lint should catch";

/** The text from the top of the guide to the end of the lookup: what every reader reads first. */
const entry = (text) => text.slice(0, text.indexOf("## The rules"));
/** One `### <n>. ` rule section, up to the next rule or `## ` heading. */
const rule = (text, n) => text.match(new RegExp(`^### ${n}\\. [\\s\\S]*?(?=^### \\d+\\. |^## )`, "m"))?.[0] ?? "";
/** The lookup row for rule n. */
const row = (text, n) => entry(text).match(new RegExp(`^\\| ${n} \\|.*$`, "m"))?.[0] ?? "";
const bytes = (s) => Buffer.byteLength(s, "utf8");

test("AC-codestyle-1: WHEN checking an import or a suppressed type error THEN the lookup names the rule and its enforcement, and keeps search-before-writing", () => {
  const text = read(GUIDE);
  const top = entry(text);
  assert.ok(top.includes(LOOKUP), "the lookup sits before the rules, so a reader meets it first");
  assert.match(top, /read only that rule's section below/, "the lookup says to read only the named rule");
  assert.match(top, /Before you write any fix, do rule 1: search the repo for code that already does the job, and reuse it\./, "the lookup keeps rule 1");
  assert.match(top, /\| Rule \| A tool can check \|/, "the lookup says which checks a tool enforces");

  // An import finding: the row names rule 14 and its lint checks; the rule keeps every line.
  assert.match(row(text, 14), /deep relative imports, import order, no `index\.ts` re-export files/);
  const r14 = rule(text, 14);
  assert.match(r14, /^### 14\. Naming and imports/);
  for (const line of ["kebab-case", "path alias (`@/lib/errors`)", "outside packages, then the alias, then relative paths", "No barrel files", "rule 4 in [app-conventions.md](app-conventions.md)", "**Why:**"]) {
    assert.ok(r14.includes(line), `rule 14 keeps "${line}"`);
  }

  // A suppressed type error: the row names the comment rule and both directives; the rule keeps the exception route.
  assert.match(row(text, 4), /`ban-ts-comment` \(`@ts-ignore`, `@ts-expect-error`\)/);
  assert.match(row(text, 4), /`no-explicit-any`.*`eslint-disable` without a description, `as unknown as`/);
  const r4 = rule(text, 4);
  assert.match(r4, /^### 4\. No type escape hatches/);
  assert.match(r4, /a comment on the same line or the line above with the reason and an issue number, and the reviewer flags it/);

  // Rule 1 itself is still in full.
  assert.match(rule(text, 1), /search the repo for one that does the job and reuse it\. Two helpers that do the same thing are a review finding\./);
});

test("AC-codestyle-1 support: the cut keeps every rule, every lint check, the judgement list and every link target", () => {
  const text = read(GUIDE);
  for (let n = 1; n <= 15; n++) assert.ok(rule(text, n), `rule ${n} is still in the guide`);
  const checks = ["`knip`", "`no-console` outside the logger", "TODOs without `#<number>`", "`max-lines` (warn 300, error 500)",
    "`max-lines-per-function` (about 60)", "arbitrary Tailwind values and raw colour literals outside the token files",
    "`no-empty` for catch blocks", "a catch whose error is never used", "kebab-case filenames",
    "`no-restricted-syntax` for `parseFloat`, `Date.now()`, `new Date()` and `Date.parse` in services", "`process.env` outside `lib/env.ts`"];
  for (const c of checks) assert.ok(entry(text).includes(c), `the lookup keeps ${c}`);
  for (const n of [3, 5, 6, 11, 15]) assert.ok(row(text, n), `the lookup has a row for rule ${n}`);
  assert.ok(entry(text).includes("Rules 1, 2, 7, 8, 9, 10, 12 and 13 need judgement. `pr-review` checks them by hand."));
  assert.equal(text.split(LOOKUP).length, 2, "the lookup is in one place, not copied");
  for (const link of ["(testing.md)", "(app-conventions.md)", "(code-style-go.md)"]) assert.ok(text.includes(link), `the guide still links ${link}`);
  for (const heading of ["## The rules", LOOKUP, "## Your own preferences", "<!-- Add your rules below this line. -->"]) {
    assert.ok(text.includes(heading), `the guide keeps ${heading}`);
  }
});

test("AC-codestyle-2 support: the lookup route to an import and a type-error rule reads fewer bytes than the whole guide", () => {
  const text = read(GUIDE);
  const route = bytes(entry(text)) + bytes(rule(text, 4)) + bytes(rule(text, 14));
  assert.ok(route < bytes(text) / 2, `route ${route} B is under half of the whole guide, ${bytes(text)} B`);
});

test("the shipped copies match the guide", () => {
  const text = read(GUIDE);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} matches ${GUIDE}`);
});
