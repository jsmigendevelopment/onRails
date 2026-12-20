import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3068 slice 4: Full is already selected and the person types one prompt. The path is `automation`'s "Full picked?"
// bullet (or step 2, or `idea` step 0's one-prompt line), then references/full-kickoff.md. A shorter reference must keep
// the statement said word for word, how each pick is recorded, how the review reaches the person, and every kickoff
// branch, without sending the reader through the other levels.
const SOURCE = ".agents/skills/automation/references/full-kickoff.md";
const COPY = ".claude/skills/automation/references/full-kickoff.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5).
const BEFORE_BYTES = 1472;

const STATEMENT = '*"Type your idea once. Agents decide everything else and keep going. You take on the risk of what they do. You can steer any time."*';
const REQUIRED = [
  ["load condition", "Load only when Full is picked (`automation` step 2, or `idea` step 0)."],
  ["other levels never load it", "Custom never needs it; Recommended and Hands-on keep every wait (the review, the wireframe approval)."],
  ["statement", `Full picked? Say exactly: ${STATEMENT}`],
  ["kickoff", 'On Full, `/idea "<pitch>"` runs the whole kickoff with no person step:'],
  ["auto grill", "- **Auto grill** answers the seed questions from the pitch, guesses and records the rest (`idea`'s `references/grill-auto.md`)."],
  ["review delivery", '- **The review** is written in full, every pick marked "AI pick, not reviewed". An ℹ️ FYI sends its link. Nothing waits on it.'],
  ["wireframes", "- **The wireframes:** both stages run, approval gate skipped."],
  ["later steps", "- **Naming, the stack** (the recommended picks), **the pyramid, the issues and the loop** follow, unasked."],
  ["steering", "- **The person steers any time,** in the review or in chat. A changed one-way door becomes a re-plan issue that names what it costs to change."],
  ["always-stop", "- **Still never:** the always-stop list. Only what needs the person (a missing key or account, paying, their own logins, real data after launch, stopping a running strongest-tier job) is parked as a \"Waiting on you\" record with an FYI. The loop goes on."],
  ["decision record", 'Every pick above, wireframe row included, follows `full.md` (`automation`\'s "Full automation" section) and is recorded as "AI pick, not reviewed" by the PM or CTO, never a builder.'],
];

/** The required parts `doc` loses, in order: the first one missing or out of place, by name. */
function lost(doc) {
  const out = [];
  let at = 0;
  for (const [name, part] of REQUIRED) {
    const i = doc.indexOf(part, at);
    if (i < 0) out.push(name);
    else at = i + part.length;
  }
  return out;
}

const text = read(SOURCE);
const automation = read(".agents/skills/automation/SKILL.md");
const idea = read(".agents/skills/idea/SKILL.md");

test("AC-1913174-1: WHEN Full is already selected THEN the statement, the decision record and the review delivery stay in the kickoff reference", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.deepEqual(lost(text), [], `${SOURCE} keeps every required part, in order`);
  // No walk through the other levels: no level table, no other level's steps, only the one line that says they skip it.
  assert.ok(!text.includes("| Level |"), "no level table");
  assert.equal(text.match(/Recommended|Hands-on|Custom/g).length, 3, "the other levels appear only in the skip line");
  // Every destination resolves.
  assert.match(automation, /^- \*\*Full picked\?\*\* Load `references\/full-kickoff\.md`: the one-prompt line to say word for word, and the one-prompt kickoff\./m);
  assert.match(automation, /^\| `references\/full-kickoff\.md` \| Full is picked \(step 2, or `idea` step 0\)/m);
  assert.match(automation, /^## Full automation$/m);
  assert.match(automation, /"AI pick, not reviewed" names the PM and CTO only: a builder never picks\./);
  assert.match(read(".agents/skills/automation/references/full.md"), /^\*\*Builders never pick \(#1506\)\.\*\*/m);
  assert.match(read(".agents/skills/idea/references/grill-auto.md"), /\S/);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the reference is under ${BEFORE_BYTES} B`);
});

test("AC-1913174-1: WHEN Full comes from step 2 or idea step 0 THEN the alternate route reaches the same statement", () => {
  assert.match(automation, /^2\. .*Full picked\? Say the one-prompt line in `references\/full-kickoff\.md`\./m);
  assert.match(idea, /Full picked\? Say `automation`'s one-prompt line\./);
  assert.ok(!automation.includes(STATEMENT) && !idea.includes(STATEMENT), "the statement lives only in the kickoff reference");
});

test("AC-1913174-1: the lookup catches a required branch lost while trimming", () => {
  for (const [name, part] of REQUIRED) assert.deepEqual(lost(text.replace(part, "")), [name], `dropping ${name} is caught`);
});
