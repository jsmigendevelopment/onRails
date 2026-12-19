import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3068 slice 3: a person at `join` step 0 picks Custom. The path is join/references/automation-choice.md, then the
// `automation` skill's step 3 for the switches. A shorter reference must keep the first-question order, the line that
// tells the level from the risk dial, the Custom route to switch selection and the other levels' routes.
const SOURCE = ".agents/skills/join/references/automation-choice.md";
const COPY = ".claude/skills/join/references/automation-choice.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 57f67e9e).
const BEFORE_BYTES = 1338;

const text = read(SOURCE);
const automation = read(".agents/skills/automation/SKILL.md");
const join = read(".agents/skills/join/SKILL.md");
const step = (doc, n) => {
  const i = doc.search(new RegExp(`^${n}\\. `, "m"));
  assert.ok(i >= 0, `no step ${n}`);
  const j = doc.slice(i + 1).search(/^(\d+\. |## )/m);
  return doc.slice(i, j < 0 ? doc.length : i + 1 + j);
};
const inOrder = (doc, parts, label) => {
  let at = 0;
  for (const p of parts) {
    const i = doc.indexOf(p, at);
    assert.ok(i >= 0, `${label} keeps, in order: ${p}`);
    at = i + p.length;
  }
};

test("AC-1913173-1: WHEN the user chooses Custom THEN the reference keeps the first-question order, the risk dial line and the link to switch selection", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The first question, asked before anything else, then the table with the risk dial line, then the Custom route.
  inOrder(text, [
    "Load at `join` step 0.",
    "It is the first question of `/join`: ask it before the voice question and before step 1 reads anything.",
    "*the automation level is how much agents do without you; the risk dial is how careful each merge is.*",
    "| Level | Agents do | You do |",
    "| **Custom** | You set each switch. | |",
    "- Custom? Ask the switches as `automation` step 3 says.",
    "Write the answer into `docs/stack.md` in step 7.",
  ], SOURCE);
  // The risk dial line is shown with the table, as its own distinction.
  assert.match(text, /^Show this table and one line on how it differs from the risk dial: \*the automation level/m);
  // The link resolves: automation step 3 is the Custom switch selection, and its switches are where the reference says.
  assert.match(text, /Short form of `automation`'s "The four levels" and "The switches"\./);
  assert.match(automation, /^## The four levels$/m);
  assert.match(automation, /^## The switches$/m);
  assert.match(step(automation, 3), /^3\. \*\*Custom\?\*\* Ask the switches three at a time, each with the Recommended value as the suggestion\./);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the reference is under ${BEFORE_BYTES} B`);
});

test("AC-1913173-1: WHEN another level is chosen THEN the reference keeps the suggested pick, the Full route and the write step", () => {
  for (const row of [
    "| **Recommended** (default) | Run the loop. Build, review and merge small and normal changes. Deploy to test. | Approve risky changes and schema changes. Answer batched questions. Try the app. |",
    "| **Full automation** | Everything, risky changes too, plus overnight. Never the always-stop list. | Answer blockers only. |",
    "| **Hands-on** | Plan, write issues, build one issue when you ask. | Open and merge every pull request. |",
  ]) assert.ok(text.includes(row), `${SOURCE} keeps: ${row}`);
  assert.match(text, /^- The profile's `\[defaults\] automation` is the suggested pick\. For a repo other people already ship from, recommend Hands-on or Recommended, never Full\.$/m);
  assert.match(text, /^- Full chosen\? Follow step 0's "Full chosen\? Put it on main first" bullet in `SKILL\.md` before any other pull request\.$/m);
  // Both destinations resolve in join/SKILL.md.
  assert.match(step(join, 0), /\*\*Full chosen\? Put it on main first\*\* \(#1008\)/);
  assert.match(step(join, 7), /^7\. \*\*Write it down\*\*/);
});
