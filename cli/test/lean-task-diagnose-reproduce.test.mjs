import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3069 slice 5: a symptom has no failing command yet, and a test at the public interface goes red on it. The agent
// reads diagnose step 1, then references/reproduce.md in full, to learn that this first red rung ends the search and
// where to go next. A shorter reference must not lose the stop on red, the climb on green, the none-red stop rule,
// a rung or a destination.
const SOURCE = ".agents/skills/diagnose/references/reproduce.md";
const COPY = ".claude/skills/diagnose/references/reproduce.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 0ba577c5, the base of this slice.
const BEFORE_BYTES = 1098;

const text = read(SOURCE);
const skill = read(".agents/skills/diagnose/SKILL.md");
const step1 = skill.slice(skill.indexOf("1. **Get a red check.**"), skill.indexOf("2. **Confirm, then shrink.**"));
const RUNGS = [
  "1. a failing test at the nearest seam (the public interface the bug passes through), via `test`, or `test:e2e` for a flow;",
  "2. a script: `curl` against the dev server, or the CLI with a saved input, diffed against known-good output;",
  "3. a browser repro: the `qa` skill's Playwright setup, asserting on the page, console or network;",
  "4. a captured request or event (redacted), replayed through the code path;",
  "5. \"sometimes wrong\": run it 100 times or with random inputs; \"it worked last week\": hand the check to `git bisect run`;",
  "6. last resort: a script that tells the person what to click and records what they saw.",
];
const at = (s) => {
  const i = text.indexOf(s);
  assert.ok(i >= 0, `reproduce.md keeps: ${s}`);
  return i;
};

test("AC-1913185-1: WHEN a public interface test reproduces the symptom THEN the first red rung ends the search and returns to step 1", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The route: step 1 loads the ladder only when no command goes red yet.
  assert.match(step1, /No failing command yet\? Load `references\/reproduce\.md` and climb its ladder in order\./);
  // The stop rule sits before the ladder, so a red rung 1 needs nothing further down the list.
  const stop = at("Climb in order. The first rung that goes red ends the search: go back to step 1 in `SKILL.md`, tighten it and meet its **Done when**.");
  const first = at(RUNGS[0]);
  assert.ok(stop < first, "the stop rule comes before rung 1");
  assert.match(RUNGS[0], /the public interface the bug passes through/);
  // The destination it returns to still exists in the caller.
  assert.match(step1, /\*\*Done when\*\* you can show the command and its red output\./);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `reproduce.md is under ${BEFORE_BYTES} B`);
});

test("AC-1913185-1: WHEN a rung stays green THEN the other rungs stay available, in order, and none red hands back to the stop rule", () => {
  const green = at("A rung stays green? Try the next.");
  let last = green;
  for (const rung of RUNGS) {
    const i = at(rung);
    assert.ok(i > last, `the ladder keeps, in order: ${rung}`);
    last = i;
  }
  assert.ok(at("None goes red? Step 1's stop rule applies.") > last, "the none-red rule follows the last rung");
  assert.match(step1, /Can't get one\? Stop\. Say what you tried, and ask for access to where it happens/);
});

test("AC-1913185-1: WHEN the reference is trimmed THEN its safety rules and every destination survive", () => {
  assert.match(text, /never on production\./);
  assert.match(text, /Redact every token, key, cookie and email you capture or show \(`<REDACTED>`\)\./);
  for (const d of ["`SKILL.md`", "**Done when**", "`test`", "`test:e2e`", "`qa` skill", "`git bisect run`"]) {
    assert.ok(text.includes(d), `reproduce.md still names ${d}`);
  }
  assert.match(read(".agents/skills/qa/SKILL.md"), /Playwright/);
});
