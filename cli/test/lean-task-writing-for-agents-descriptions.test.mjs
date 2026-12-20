import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3052 slice 3: writing-for-agents/references/descriptions.md reads the missed-trigger route first (the description
// wording, the existing byte limit, the fix-and-retest step before AGENTS.md, and Done when) and stops at
// "**Not a new skill? Stop here.**". Only the new-skill step (the indexes a new kit skill joins) comes after it.
// A shorter missed-trigger read must not lose a wording rule, the byte limit, the retest or the way on to a new skill.
const SOURCE = ".agents/skills/writing-for-agents/references/descriptions.md";
const COPY = ".claude/skills/writing-for-agents/references/descriptions.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain dd4b7531): a missed trigger read all of it.
const BEFORE_BYTES = 1084;
const STOP = "**Not a new skill? Stop here.**";

const text = read(SOURCE);
const cut = text.indexOf(STOP);
const missed = text.slice(0, cut + STOP.length);
const rest = text.slice(cut + STOP.length);

const inOrder = (doc, lines, where) => {
  let at = 0;
  for (const s of lines) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${where} keeps, in order: ${s}`);
    at = i + s.length;
  }
};

test("AC-1913023-1: WHEN a fresh session misses a trigger THEN the read covers description wording, the byte limit and retesting before changing startup instructions", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "descriptions has the stop line");
  inOrder(missed, [
    "# The description checklist",
    "Load this when a skill is added, its description changes, or its trigger fails.",
    // The description wording.
    "1. **Start with \"Use when\"** and the job.",
    "2. **Then, in quotes, the words people really say:** `(\"debug this\", \"it's broken\")`. One phrase per distinct case. Three ways to say the same case is one case.",
    "3. **Use the words of the person, the issues and other skills.** Shared words make it fire.",
    // The existing byte limit and the check that enforces it.
    "4. **At most 250 bytes, triggers only:** steps go in the body. In the kit, `node scripts/sync-skills.mjs --check` fails a longer one.",
    // Fix the words and retest before touching the startup instructions.
    "5. **A skill misses a trigger?** Fix the description's words first. Copying the skill into `AGENTS.md` is the last resort. Before it, retest the fix in a fresh session.",
    "**Done when** each step holds, `node scripts/sync-skills.mjs --check` passes in the kit, and a fresh session fires the skill on each quoted phrase.",
  ], "the missed-trigger read");
  // The new-skill indexes are not in this read.
  assert.doesNotMatch(missed, /6\. |the cheat sheet|`CHANGELOG\.md`|`README\.md`/);
  const bytes = Buffer.byteLength(missed, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the missed-trigger read is ${bytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913023-1: WHEN the skill is new THEN the rest keeps step 6 and every index a new kit skill joins", () => {
  inOrder(rest, [
    "6. **A new skill in the kit:** add it to the skills list in `AGENTS.md`, the skill count and table in `README.md`, the cheat sheet if a person might type it, and a `CHANGELOG.md` line.",
  ], "the new-skill rest");
  const steps = [...text.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6], "six steps, numbered in order");
  assert.ok(Buffer.byteLength(text, "utf8") <= BEFORE_BYTES, "the whole file, read for a new skill, is no larger than before");
});
