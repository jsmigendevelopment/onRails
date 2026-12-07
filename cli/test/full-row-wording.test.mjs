// #1641: when the person picks Full, `idea`, `join` and `automation` each write a decision row whose Decision text names
// "Full automation", so the merge guard (#1607) counts the project as Full from its first commit. These tests pin the
// wording in the three skills, and parse the row each one prescribes with the guard's own parser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fullRow } from "../src/full-row.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
/** The one line in a skill that starts with `start`. */
const line = (path, start) => {
  const found = read(path).split("\n").filter((l) => l.trimStart().startsWith(start));
  assert.equal(found.length, 1, `${path}: one line starts with ${start}`);
  return found[0];
};
const SKILLS = {
  "idea step 0": line(".agents/skills/idea/SKILL.md", "- The profile's `[defaults] automation` is the suggested pick."),
  "join step 0": line(".agents/skills/join/SKILL.md", "- **Full chosen? Put it on main first** (#1008)."),
  "automation step 4": line(".agents/skills/automation/SKILL.md", "4. **Write it** to the \"Automation level\" section"),
};
const DECISION = /Decision text reads `(Full automation: "<their exact words>")`/;

// The decisions table header from the `idea` template, and a docs/stack.md that says Full.
const template = read(".agents/skills/idea/templates/decisions.md").split("\n");
const header = template.filter((l) => l.startsWith("| # |") || l.startsWith("|---")).join("\n");
const FULL_STACK = read(".agents/skills/idea/templates/stack.md").replace(/(\*\*Level:\*\*\s*)recommended/, "$1full");
const counts = (decision, originator = "person") =>
  fullRow(new Map([
    ["docs/stack.md", FULL_STACK],
    ["docs/decisions.md", `# Decisions\n\n${header}\n| 1 | 2026-12-07 | ${decision} | full, recommended, hands-on |  | chosen | ${originator} |\n`],
  ]));

test("AC-1641-1: WHEN idea, join or automation records Full THEN its instruction says the Decision text names \"Full automation\", with the person's words quoted and originator person", () => {
  for (const [where, text] of Object.entries(SKILLS)) {
    assert.match(text, DECISION, `${where} names the Decision text`);
    assert.match(text, /`Full automation: "<their exact words>"`[^.]*originator `person`|originator `person`[^.]*`Full automation: "<their exact words>"`/, `${where} says originator person`);
    assert.match(text, /counts a project as Full only from a row by the person that names Full automation \(#1607\)/, `${where} says why`);
  }
});

test("AC-1641-2: WHEN the row each skill prescribes is parsed with full-row.mjs THEN it counts", () => {
  assert.ok(FULL_STACK.includes("**Level:** full"), "the stack fixture says Full");
  assert.match(header, /^\| # \| Date \| Decision \|.*\| Originator \|$/m, "the template's table header");
  for (const [where, text] of Object.entries(SKILLS)) {
    const decision = DECISION.exec(text)[1].replace("<their exact words>", "Full. Agents decide, I steer.");
    assert.deepEqual(counts(decision), { ok: true, id: "1" }, `${where}'s row counts`);
  }
  // The control: the natural wording the issue names doesn't count, and neither does the right wording from an agent.
  assert.equal(counts('Automation level: full "Full. Agents decide, I steer."').ok, false);
  assert.equal(counts('Full automation: "Full. Agents decide, I steer."', "AI pick, not reviewed").ok, false);
});
