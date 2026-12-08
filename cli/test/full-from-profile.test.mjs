// #1748: a project counts as Full only from the person's own words. A profile that says Full gets one yes-or-no question
// in `idea` step 0, and only a yes is quoted in the `person` row. These tests pin that text, and that every copy matches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const IDEA = readFileSync(join(root, ".agents/skills/idea/SKILL.md"), "utf8");
const QUESTION = '"Your profile suggests Full automation. Use Full for this project? (yes/no)"';
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
const ZERO = between(IDEA, "0. **Load the person's profile.**", "1. **Listen to the pitch.**");
const LEVEL = between(ZERO, "**Then ask the first question: the automation level**", "| Level |");
const ONE_PROMPT = between(IDEA, "**One prompt on Full automation.**", "\n");
const count = (text, part) => text.split(part).length - 1;

test("AC-1748-1: WHEN idea/SKILL.md step 0 is read THEN a profile-only Full gets exactly the one yes-or-no question, and only a yes makes the person row, quoting it", () => {
  assert.equal(count(IDEA, QUESTION), 1, "the question is written once, in step 0");
  assert.match(LEVEL, /Only the profile's `\[defaults\] automation` is `full`\? Ask exactly this, and nothing else: \*"Your profile suggests Full automation\. Use Full for this project\? \(yes\/no\)"\*/);
  assert.match(LEVEL, /A yes is "their exact words" for the row below\./);
  // The row below is the one with the person's exact words and originator `person`.
  assert.match(ZERO, /Write the answer to `kickoff\/decisions\.md` as a row: the level, the person's exact words in quotes, originator `person`/);
  // The person named Full themselves? Their words are quoted, and nothing is asked.
  assert.match(LEVEL, /The person named Full in their own words \(in the pitch, or earlier in the chat\)\? Don't ask: quote those words\./);
});

test("#1748 threat 1: WHEN only the profile says Full THEN the step never takes the profile as the person's answer", () => {
  assert.match(LEVEL, /The profile alone is never the person's answer\./);
  assert.doesNotMatch(IDEA, /quote (that|the) profile line/);
  assert.doesNotMatch(IDEA, /They set it themselves/);
  assert.doesNotMatch(IDEA, /`full`\), don't ask: take it/);
});

test("#1748 threat 2: WHEN the person answers no, or doesn't answer THEN the level is asked the normal way", () => {
  assert.match(LEVEL, /A no, or no answer, goes to the table and the normal question\./);
  // The no-answer case is in the same sentence as the no, so a silent run can't fall through to Full.
  assert.ok(LEVEL.indexOf("A no, or no answer") > LEVEL.indexOf(QUESTION), "the fallback follows the question");
});

test("AC-1748-2: WHEN line 10 is read THEN the one-prompt run counts as Full only from the person's words or that yes", () => {
  assert.match(ONE_PROMPT, /and the level is Full \(they said so, or answered yes to step 0's profile question; never from the profile alone\)\? Ask nothing else, from step 0 to the loop\./);
  assert.doesNotMatch(ONE_PROMPT, /or the profile's `\[defaults\] automation = "full"`\)/);
});

// The runner's own context would make the nested `node --test` skip its files and exit 0 with nothing run.
const NESTED = { NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined };

test("AC-1748-3: WHEN full-from-first-commit.test.mjs runs THEN it passes", () => {
  const file = join(root, "cli/test/full-from-first-commit.test.mjs");
  const args = ["--require", join(root, "cli/test/safe-path-preload.mjs"), "--test", "--test-reporter=tap", file];
  const r = spawnSync(process.execPath, args, { cwd: join(root, "cli"), encoding: "utf8", env: safeEnv(NESTED), timeout: 120_000 });
  assert.equal(r.status, 0, r.stdout.slice(-4000) + r.stderr);
  assert.match(r.stdout, /^# pass [1-9]/m, "its tests ran");
  assert.match(r.stdout, /^# fail 0$/m);
});

test("AC-1748-5: WHEN the skills are synced and the bundle is checked THEN every copy matches", () => {
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(root, script), "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
