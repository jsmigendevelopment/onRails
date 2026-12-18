// #621: three wording gaps left after #468. They pin the text a background thread or a builder briefed by the live
// thread reads, so each line says one thing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const build = read(".agents/skills/build/SKILL.md");
// #2575: Show it moved out of the entry file into build's references.
const showIt = read(".agents/skills/build/references/show-it.md");
const research = read(".agents/skills/research/SKILL.md");
/** The research step 2 line: the one that starts "2. **Run it in its own thread**". */
const step2 = research.split("\n").find((l) => l.startsWith("2. **Run it in its own thread**"));

test("AC-621-1: WHEN a background thread reads research step 2 THEN it starts no second research thread, so step 5's fresh-session check stays", () => {
  assert.ok(step2, "found research step 2");
  assert.match(step2, /do the research here and start no second research thread\./);
  assert.doesNotMatch(step2, /start no second thread/);
  assert.match(research, /^5\. \*\*Fact-check before anyone acts on it\.\*\* A fresh session/m);
});

test("AC-621-2: WHEN a builder briefed by the live thread reads build's Done when and step 3 of Show it THEN both name the live thread", () => {
  const done = showIt.split("\n").find((l) => l.startsWith("**Done when** built alone:"));
  assert.ok(done, "found Show it's Done when");
  assert.match(done, /In the loop, or briefed by the live thread: the screenshots are on `screenshots\/pr-<n>`/);
  assert.match(showIt, /\*\*In a cloud session\*\* \(Claude Code sets `CLAUDE_CODE_REMOTE=true`\) \*\*or in the loop, or briefed by the live thread,\*\* give both:/);
});

test("AC-621-3: WHEN an agent reads build step 14's live-thread bullet THEN it says the in-the-loop path, not a git branch", () => {
  assert.match(build, /\*\*Briefed by the live thread\?\*\* Take the in-the-loop path too\. Report back to that thread, and don't open `coordinate`/);
  assert.doesNotMatch(build, /Take this branch too/);
});
