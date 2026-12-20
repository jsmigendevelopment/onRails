import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3052 slice 1: new/SKILL.md reads the fix route first (where am I, the one open question, the sort against the
// record, the fix line, the fix handoff, too big, the report and Done when) and stops at "**A fix: stop here.**".
// The change and feature lines, their handoffs and the References table that loads change.md and feature.md come
// after it. A shorter fix read must not lose a sorting branch, the fix handoff or the way on to a change or a feature.
const SOURCE = ".agents/skills/new/SKILL.md";
const COPY = ".claude/skills/new/SKILL.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9): a reproducible bug read all of it.
const BEFORE_BYTES = 5688;
const STOP = "**A fix: stop here.** A change or a feature reads on.";

const text = read(SOURCE);
const cut = text.indexOf(STOP);
const fix = text.slice(0, cut + STOP.length);
const rest = text.slice(cut + STOP.length);

const inOrder = (doc, lines, where) => {
  let at = 0;
  for (const s of lines) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${where} keeps, in order: ${s}`);
    at = i + s.length;
  }
};

test("AC-1913021-1: WHEN a person gives a reproducible bug THEN the fix read reaches the fix route and still points to the change and feature paths", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "new has the fix stop line");
  inOrder(fix, [
    "description: Use when the person wants something new or different",
    "**You** sort it into a fix, a change or a feature, never them.",
    "Something that looks like a bug may be a choice they made on purpose and now want different. The record tells you which.",
    "**This is the live thread** (rule 17 in `AGENTS.md`)",
    "**Your brief came from another thread?** Never hand your own job down again",
    "**On Full automation** (`docs/stack.md`), ask only step 2's question.",
    // Step 1: all three places, two of which leave for other skills.
    "**No project here**", "Then open `idea` and follow it from the top. Stop here.",
    "**An existing repo that isn't set up**", "Then open `join` and follow it from the top. Stop here.",
    "**A known project** (`docs/state.md` exists): go on to step 2.",
    // Step 2: the one open question.
    "*\"What do you want to change or add?\"*",
    "never offer them a list of kinds to choose from.",
    // Step 3: every place the record is read, and every row of the sorting table.
    "`test-by-hand-as-the-user`",
    "the acceptance checks (`AC-<issue>-<n>`) of the issues that built that part (`git log --grep`, the issue bodies);",
    "`grep -rnE \"Replaces decision <id>([^-0-9]|$)\" docs/decisions.md docs/decisions/`;",
    "`docs/design.md` (the screens, the states, the tokens) and `docs/mvp.md`;",
    "`docs/features.md`, in case it's already a row.",
    "| The app breaks its own record: an AC, a decision or the design says one thing, and the app does another | **fix** | The record already says what's right. |",
    "| The app does what the record says, and the person wants it different | **change** |",
    "A \"looks like a bug\" that was built on purpose lands here.",
    "| Nothing in the record covers it | **feature** | It's new. |",
    "Both a fix and something more? Split it: one fix, and the rest as a change or a feature.",
    // Step 4: the fix line, the pointer on, and the correction rule.
    "- fix: *\"That's a fix: AC-412-2 says the list is sorted newest first, and it shows oldest first.\"*",
    "- change or feature: the lines in \"A change or a feature\" below.",
    "They correct you? Take their correction and go on. Don't argue, and don't ask again. On Full, say it and go straight on.",
    // Step 5: the fix handoff, the pointer on, and too big.
    "- **A fix:** open `issues` and write **one** issue now: what they saw, what the record says, the AC it breaks, and a try line. Tag it with the current pass. Never file a change as a fix.",
    "- **A change or a feature:** follow \"A change or a feature\" below.",
    "**Too big for the current pass** (a new area of the app, a new outside service, or a data migration), whatever its kind",
    "originator **person**, status `idea`",
    "the person says go before it runs.",
    // Step 6 and Done when.
    "6. **Report, in at most 5 lines:**",
    "the current pass (the loop's next sweep claims a `ready` issue)",
    "- how they'll try it: the issue's try line.",
    "## Done when",
    "- A fix has one issue; a change has a new decision that names the one it replaces, and its issue; a feature has issues or a `docs/features.md` row.",
    "- The report names what was filed and when the loop picks it up.",
  ], "the fix read");
  // The change and feature details are not in the fix read.
  assert.doesNotMatch(fix, /chose a sidebar on purpose|covers exports|`references\/change\.md`|`references\/feature\.md`/);
  const bytes = Buffer.byteLength(fix, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the fix read is ${bytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913021-1: WHEN the pick is a change or a feature THEN the rest keeps both lines, both handoffs and the References rows", () => {
  inOrder(rest, [
    "## A change or a feature",
    "- change: *\"That's a change: decision <id> chose a sidebar on purpose. I'll write a new decision that replaces it.\"* (the real id)",
    "- feature: *\"That's new: nothing in the record covers exports.\"*",
    "- **A change:** open `references/change.md` now and follow it: the short grill, a new decision whose line says `Replaces decision <id>`, and the issue.",
    "- **A feature:** open `references/feature.md` now and follow it: the mini grill, the wireframes stages, the pyramid cut, the issues and when it's built.",
    "## References",
    "Load a file only when its row fits.",
    "| `references/change.md` | Step 5: your pick is a change. |",
    "| `references/feature.md` | Step 5: your pick is a feature. |",
  ], "the change-or-feature rest");
});

test("AC-1913021-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "`idea`", "`join`", "`/idea`", "`/join`", "`docs/state.md`", "`docs/stack.md`", "`AGENTS.md`", "\"Full automation\"",
    "`test-by-hand-as-the-user`", "`docs/decisions.md`", "`docs/decisions/`", "`docs/design.md`", "`docs/mvp.md`",
    "`docs/features.md`", "`issues`", "`references/change.md`", "`references/feature.md`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `new still names ${d}`);
  assert.equal(text.match(/^---\nname: new\ndescription: .+\n---\n/)?.length, 1, "front matter unchanged in shape");
  assert.ok(text.startsWith(read(COPY).slice(0, 200)), "the copy starts the same");
});
