import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3064 slice 5: idea's references/wireframes-detail.md (stage 2) used to send every reader to the top of
// wireframes-layout.md for its stage table, then "Screen by screen" and "The prototype". A session that resumes with
// stage 1 and the theme tokens done needs only those two sections, so the file now names them alone and says where to
// pick up. A fresh stage 2 still finds the stage table. Trimming must keep the step order, the core screen's states,
// the different Full recording, and every destination.
const SOURCE = ".agents/skills/idea/references/wireframes-detail.md";
const COPIES = [".claude/skills/idea/references/wireframes-detail.md"];
const LAYOUT = ".agents/skills/idea/references/wireframes-layout.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On 42d8d9313 (and aimain db271163): the whole stage-2 file, plus wireframes-layout.md from its top (the stage table)
// through "The prototype", since the file named the stage table first.
const BEFORE_BYTES = 2557 + 1858;

const text = read(SOURCE);
const layout = read(LAYOUT);

/** The `## name` section of `doc`, heading included, up to the next `## `. */
function section(doc, name) {
  const at = doc.indexOf(`\n## ${name}\n`);
  assert.ok(at >= 0, `${name} is a section`);
  const end = doc.indexOf("\n## ", at + 1);
  return doc.slice(at + 1, end < 0 ? doc.length : end + 1);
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

test("AC-1913135-1: WHEN stage one and theme selection are complete THEN the path keeps the order, the core screen and the Full recording", () => {
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is a synced copy of ${SOURCE}`);
  // The reader is told which shared sections to read, and where to pick up.
  assert.match(text, /"Screen by screen" and "The prototype" in `wireframes-layout\.md`, next to this file, hold here too; its stage table sets the tier when stage 2 starts\./);
  assert.match(text, /Before the repo exists, write to `kickoff\/`, not `docs\/`\./);
  assert.match(text, /^\*\*Resuming with theme tokens in `design\.md`\?\*\* Go on at the first screen step 3 hasn't detailed, or at step 4 once all are\.$/m);
  // Both named sections still exist in the layout file.
  for (const name of ["Screen by screen", "The prototype"]) section(layout, name);
  // The steps, in their original order and numbering.
  inOrder(text, [
    "## Stage 2: detailed UI and UX",
    "1. **Read** `features.md`, `mvp.md`, \"Look and feel\" in `design.md`, and the stage-1 screens with the person's notes.",
    "2. **Theme tokens.** Turn \"Look and feel\" into tokens under \"Theme tokens\" in `design.md`",
    "text contrast 4.5:1 or more in both",
    "as a CSS variable on `:root`. Light and dark follow the device, plus a toggle.",
    "3. **Detail each screen** in stage-1 order, keeping the agreed layout unless the person asks.",
    "Update its sketch in `design.md`.",
    "4. **The core screen's states:**",
    "   - **Empty:** an icon, one line on why, and the first action.",
    "   - **Error:** an icon, a title, a specific message, a next action and a reference ID.",
    "   - **Loading:** a skeleton shaped like the real content, not a grey box.",
    "5. **Below Full, revise until they say yes** to the full set, changing sketches and prototype together. A \"yes\" with changes is not a yes yet.",
    "6. **Record it.** Run `git hash-object docs/wireframes/index.html` (works without a repo). Add a row to `decisions.md`: `Wireframes approved: <date>, <hash>`, with the screens covered. Commit both files if there's a repo.",
    "**On Full,** skip step 5's wait; step 6's row reads `Wireframes: AI pick, not reviewed: <date>, <hash>`. Add the prototype's path to the review's FYI, or send one. A later change from the person is a changed screen.",
    "**Done when** every MVP screen and the core screen's states are detailed in `design.md` and the prototype, and `decisions.md` has an approval row (on Full, the AI-pick row) whose hash matches the file.",
    "## Rules",
    "- **Approval is once, for the full stage-2 set.** Per-screen comments are feedback, not approval.",
    "- **A changed screen goes back through approval:** redraw, show, add a new approval row; the old row stays. On Full, a screen the agents change (first plan, a pass or a re-plan) gets a `Wireframes: AI pick, not reviewed` row and an ℹ️ FYI instead.",
    "- **New screens later** (`/join` or a big feature): both stages, for the new screens only, in the same prototype: stage 1 once the flow is clear (`wireframes-layout.md`), stage 2 once the look is agreed (this file).",
  ], "stage 2");
  // Steps 1-6 each appear once, so callers citing "steps 2 and 6" and "steps 5 and 6" still land.
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(text.match(new RegExp(`^${n}\\. \\*\\*`, "gm"))?.length, 1, `step ${n}`);
});

test("AC-1913135-2: WHEN replaying the resume THEN the required reading is smaller, and a fresh stage 2 still reaches the stage table", () => {
  const resume = bytes(text) + bytes(section(layout, "Screen by screen")) + bytes(section(layout, "The prototype"));
  assert.ok(resume < BEFORE_BYTES, `resume read ${resume} B is under ${BEFORE_BYTES} B`);
  // The fresh route: the stage table still sets stage 2's tier and the ask-first rule.
  assert.match(layout, /\| \*\*2\. Detailed UI and UX\*\* \| the look-and-feel topic is answered \| Strongest · high\. Below Full, ask first unless the profile says not to\. On Full automation, use the current model\. \|/);
});
