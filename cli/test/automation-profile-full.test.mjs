// #1753: `automation` never takes a profile's Full as the person's answer (the same rule #1748 sets for `idea` step 0).
// Step 1 calls the profile's level a suggestion, step 2 asks `idea` step 0's one question before a profile-only Full,
// and step 4 writes a Full `person` row only with the person's quoted words. These tests pin that text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
const AUTOMATION = read(".agents/skills/automation/SKILL.md");
const IDEA = read(".agents/skills/idea/SKILL.md");
const between = (text, start, end) => {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `found ${start}`);
  return text.slice(from, text.indexOf(end, from));
};
const STEP_1 = between(AUTOMATION, "1. **Read the current level**", "2. **Show the four-level table,**");
const STEP_2 = between(AUTOMATION, "2. **Show the four-level table,**", "3. **Custom?**");
const STEP_4 = between(AUTOMATION, "4. **Write it**", "5. **Tell the loop.**");
// The question as #1748 wrote it, and as `idea` step 0 has it now: step 2 must ask the same words, never a rewording.
const QUESTION = '"Your profile suggests Full automation. Use Full for this project? (yes/no)"';
const IDEA_QUESTION = /Ask exactly this, and nothing else: \*("[^"]+")\*/.exec(IDEA)?.[1];
const count = (text, part) => text.split(part).length - 1;

test("AC-1753-1: WHEN automation steps 1 and 2 are read THEN step 1 calls the profile's level a suggestion, and a profile-only Full gets idea step 0's exact question and is taken only on a yes", () => {
  assert.match(STEP_1, /No section yet\? The default is `\[defaults\] automation` in the profile, else Recommended\. The profile's level is then only a suggestion: it is not the person's answer, and it doesn't make this project Full\./);
  assert.match(STEP_2, /On Full, ask nothing: set the level the person named, or keep the current one and put the table in the FYI\. "On Full" here means a level `docs\/stack\.md` already records\./);
  assert.match(STEP_2, /A Full that comes only from the profile gets one question, the one `idea` step 0 asks \(#1748\), in its exact text, a yes or no: \*"Your profile suggests Full automation\. Use Full for this project\? \(yes\/no\)"\* Take Full only on a yes\./);
  // Word for word as `idea` step 0 has it, and asked once.
  assert.equal(IDEA_QUESTION, QUESTION, "idea step 0 still asks this question");
  assert.equal(count(STEP_2, `*${IDEA_QUESTION}*`), 1, "step 2 quotes idea step 0's question once");
  assert.equal(count(AUTOMATION, "Your profile suggests"), 1, "no other wording of the question in the skill");
});

test("#1753 threat 3: WHEN the person answers no, or doesn't answer THEN step 2 never reads it as yes", () => {
  assert.match(STEP_2, /Take Full only on a yes\. A no, or no answer, gets the table and the normal question\./);
  assert.ok(STEP_2.indexOf("A no, or no answer") > STEP_2.indexOf(QUESTION), "the fallback follows the question");
});

test("AC-1753-2: WHEN step 4 is read THEN a Full person row needs the person's quoted words that pick Full, and without them no Full row and no person row is written", () => {
  assert.match(STEP_4, /Write that row only with the person's own words that pick Full: their pick in step 2, or their yes to step 2's question, quoted together with the question\./);
  assert.match(STEP_4, /No such words\? Write no Full row and no `person` row, and leave the level as it is\./);
  // The rule follows the row it limits, so the row's wording (#1641) is still read first.
  assert.ok(STEP_4.indexOf("Write that row only") > STEP_4.indexOf('`Full automation: "<their exact words>"`'), "the limit follows the row");
});
