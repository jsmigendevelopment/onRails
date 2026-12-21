import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3064 slice 2: idea's references/grill-auto.md. An automatic session that resumes with the pitch and audience on
// file (and "Provenance" already logged) reads the intro, step 1's skip line and step 2: it asks only the seed answers
// not on file, and still finds the Full override. A fresh session (the alternate route) still reads every step.
// Trimming must not lose a seed question, a Full condition, a source label or a destination.
const SOURCE = ".agents/skills/idea/references/grill-auto.md";
const COPIES = [".claude/skills/idea/references/grill-auto.md"];
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 6c56cba9 (the file was 6,774 B, as on 42d8d9313): step 1 had no skip line, so a resuming session read the
// intro, all of step 1 and all of step 2 (1,741 B) to reach the seed questions and the Full override.
const BEFORE_SCENARIO_BYTES = 1741;
const BEFORE_WHOLE_BYTES = 6774;
const SKIP = '`grill-log.md` has "Provenance"? Skip to step 2.';

const text = read(SOURCE);

/** The `## <n>.` section of `text`, heading included, up to the next `## `. */
function step(n) {
  const at = text.indexOf(`\n## ${n}. `);
  assert.ok(at >= 0, `step ${n} is a section`);
  const end = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, end < 0 ? text.length : end + 1);
}

/** Asserts each string is in `doc`, in this order. */
function inOrder(doc, parts, what) {
  let at = 0;
  for (const s of parts) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${s}`);
    at = i + s.length;
  }
}

const intro = text.slice(0, text.indexOf("\n## 1. ") + 1);
const step1 = step(1);
const step2 = step(2);
// The scenario read: intro, step 1 up to and including its skip line, then step 2.
const step1Head = step1.slice(0, step1.indexOf(SKIP) + SKIP.length + 1);
const scenario = intro + step1Head + step2;

test("AC-1913132-1: WHEN an automatic session has the pitch and audience on file THEN the remaining seeds and the Full override are reachable without re-asking", () => {
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is a synced copy of ${SOURCE}`);
  // Step 1 tells a resuming session to skip it, before anything else in the step.
  assert.ok(step1.startsWith(`## 1. Recommend a high-end run\n\n${SKIP}\n`), "step 1 opens with its skip line");
  // The Full level is found in the intro.
  assert.match(intro, /\*\*On Full automation\*\* \(the level in `kickoff\/decisions\.md`, or `docs\/stack\.md` once the folder has moved\), nothing waits on the person: each step's "On Full" line says what changes\. Recommended and Hands-on keep every wait\./);
  // An answer on file (the pitch, or any logged seed such as the audience) is never asked again; only the rest are.
  assert.ok(step2.includes("One on file counts (the pitch from `/idea` step 1, or a `grill-log.md` row): never ask it twice. Below Full, ask the rest in one round, open, with no suggestion:"));
  inOrder(step2, [
    "1. What is it, in your words?",
    "2. Who is it for?",
    "3. What is the one core thing it must do?",
    "4. Anything you never want in it?",
    'Log each with the source "person".',
    "Ask nothing else before the review: a gap you'd normally ask about becomes a pick with two alternatives.",
    "A vague core gets one follow-up: the core is never defaulted.",
    '**On Full, ask nothing.** Answer each from the pitch, source "person (pitch)", the core included.',
    'One the pitch doesn\'t answer gets your best guess, source "AI pick, not reviewed", listed first in the FYI (step 4).',
    "**Done when** all four are answered and logged.",
  ], "the seed step");
  assert.ok(bytes(scenario) < BEFORE_SCENARIO_BYTES, `the resume read is ${bytes(scenario)} B, under ${BEFORE_SCENARIO_BYTES} B`);
});

test("AC-1913132-1: WHEN nothing is on file yet THEN the alternate route still runs every step, with step 1's recommendation intact", () => {
  inOrder(step1, [
    "recommend a stronger model and more effort in one line, from `routing`'s `references/auto-grill.md`.",
    "Ask under `ask_before_strongest` (routing's first rule).",
    "Can't switch models here? Say so once, carry on with the current model and record it.",
    "On Full, don't ask: carry on with the current model and record it.",
    '**Done when** "Provenance" in `grill-log.md` names the model and effort used, and whether it was the recommended one.',
  ], "step 1");
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(text.match(new RegExp(`^## ${n}\\. `, "gm"))?.length, 1, `step ${n}`);
  inOrder(text, ["## 1. Recommend a high-end run", "## 2. Ask the seed questions, and nothing else", "## 3. Run the self-grill",
    "## 4. Show the review", "## 5. Re-check what a change touches", "## 6. Record it"], "the steps");
  assert.ok(bytes(text) <= BEFORE_WHOLE_BYTES, `the whole file is ${bytes(text)} B, not over ${BEFORE_WHOLE_BYTES} B`);
});

test("AC-1913132-1: WHEN the file is trimmed THEN the Full branches, the doors and every destination survive", () => {
  for (const s of [
    "- the data model: what's stored, and who owns it;", "- auth and access: who signs in, and who sees what;",
    "- hosting and the database;", "- money and time handling;", "- the module boundaries.",
    "(money in integer minor units with its currency, instants in UTC)",
    "**Doors never appear in the table**", "**Each door needs its own yes** to its own question.",
    '**On Full, nothing waits on the review:**',
    '`node .claude/hooks/notify.mjs --level fyi --title "Kickoff review: AI picks, not reviewed" --message "<the guesses>. Change any pick, any time." --link kickoff/review.md`',
    'On Full: every pick says "AI pick, not reviewed", and the FYI was sent.',
    'On Full: every door says "AI pick, not reviewed" there instead.',
    "The wireframe approval gate (`/idea` step 6) still holds, except on Full.",
    "**Cost to change:**", '"Re-plan: <door>"', "Topic · Was · Now · Why",
  ]) assert.ok(text.includes(s), s);
  for (const dest of ["`grill.md`", "`features.md`", "`grill-log.md`", "`decisions.md`", "`design.md`", "`docs/architecture.md`",
    "`kickoff/decisions.md`", "`docs/stack.md`", "`kickoff/review.md`", "`docs/review.md`", "`routing`'s `references/auto-grill.md`",
    "`idea`'s `references/wireframes-layout.md`", "`idea`'s `references/naming.md`, step 2", "`idea`'s `references/wireframes-detail.md`",
    "`research`", "`idea` step 7", "`issues`, \"From feedback or bugs\"", "`grill.md`'s \"Keep the record\""]) {
    assert.ok(text.includes(dest), dest);
  }
});
