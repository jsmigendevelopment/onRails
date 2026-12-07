// #1607: hostile-input timing for the person's-row read (the CTO's standing rule: every new gate scan gets one). Main's
// decisions are trusted more than a pull request, but an old or odd file must still never stall the guard. The limits
// are wall time with wide room for a slow or busy machine: each text case takes well under a second here, and the
// 2,000-file commit about 2 s, most of it the fixture (the read itself is under 0.1 s).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fullRow } from "../../.agents/skills/coordinate/scripts/full-row.mjs";
import { filesAt } from "../../.agents/skills/coordinate/scripts/full-row-main.mjs";
import { unixOnly } from "./helpers.mjs";
import { FULL_STACK, guardCheckout } from "./full-row-fakes.mjs";

const timed = (input, run, limit) => {
  const started = performance.now();
  const result = run();
  const took = performance.now() - started;
  assert.ok(took < limit, `${input}: ${Math.round(took)} ms`);
  return result;
};
const HEADER = "| # | Date | Decision | Options considered | Why | Originator |\n|---|---|---|---|---|---|\n";

test("#1607: WHEN docs/decisions.md is 5 MB of hostile table text THEN the row read stays linear", () => {
  const big = 5_000_000;
  const hostile = {
    "one line of pipes": `${HEADER}|${"|".repeat(big)}\n`,
    "escaped pipes": `${HEADER}| 1 |${"\\|".repeat(big / 2)}\n`,
    "a header repeated on every line": `${HEADER.repeat(big / HEADER.length)}`,
    "200,000 rows, none from the person": `${HEADER}${"| 1 | d | Full automation | a | b | AI pick, not reviewed |\n".repeat(200_000)}`,
    "200,000 person rows, all replaced": `${HEADER}${"| 7 | d | Full automation | a | b | person |\n".repeat(200_000)}Replaces decision 7.\n`,
    "one replace sentence naming a million ids": `Replaces decisions ${"1-2 ".repeat(big / 4)}\n`,
    "replace words with no id": `${"replaces decision ".repeat(big / 18)}\n`,
    "an originator of slashes": `${HEADER}| 1 | d | Full automation | a | b | person ${"/ ".repeat(big / 2)}|\n`,
    "a decision of spaces": `${HEADER}| 1 | d | full${" ".repeat(big)}automatio |  person |\n`,
    // #1642 round 2 (B): a run of spaces in the originator, before a missing or present sign-off, and before a note.
    "an originator of spaces": `${HEADER}| 1 | d | Full automation | a | b | person ${" ".repeat(big)}x |\n`,
    "a sign-off of spaces": `${HEADER}| 1 | d | Full automation | a | b | person ·${" ".repeat(big)}x |\n`,
    "spaces before a note": `${HEADER}| 1 | d | Full automation | a | b | person${" ".repeat(big)}(x |\n`,
  };
  for (const [input, text] of Object.entries(hostile)) {
    timed(input, () => fullRow(new Map([["docs/stack.md", FULL_STACK], ["docs/decisions.md", text]])), 3000);
  }
  const file = `${"- **Decision:** Full automation\n".repeat(100_000)}- **Originator:** person\n`;
  assert.equal(timed("a file with 100,000 Decision lines", () => fullRow(new Map([["docs/stack.md", FULL_STACK], ["docs/decisions/1-1.md", file]])), 3000).ok, false);
  const spaces = `- **Decision:** Full automation\n- **Originator:** person ${" ".repeat(big)}x\n`;
  assert.equal(timed("a file whose originator is 5 MB of spaces", () => fullRow(new Map([["docs/stack.md", FULL_STACK], ["docs/decisions/1-1.md", spaces]])), 3000).ok, false);
});

test("#1607: WHEN main's commit holds 2,000 decision files THEN the git read stays linear", unixOnly, async () => {
  const files = { "docs/stack.md": FULL_STACK };
  for (let i = 1; i <= 2000; i++) files[`docs/decisions/${i}-1.md`] = `# Decision ${i}-1\n\n- **Decision:** Item ${i}. ${"x".repeat(2000)}\n- **Originator:** AI pick, not reviewed\n`;
  const last = `${2001}-1`; // built, so the decision-cite check doesn't read it as a cite
  files[`docs/decisions/${last}.md`] = `# Decision ${last}\n\n- **Decision:** Full automation.\n- **Originator:** person\n`;
  const guard = guardCheckout(undefined, files);
  const root = guard.script.replace(/\/\.agents\/.*$/, "");
  const started = performance.now();
  const read = await filesAt(guard.sha, root);
  const took = performance.now() - started;
  assert.ok(took < 15000, `2,000 files: ${Math.round(took)} ms`);
  // Only the files that name Full automation or a replaced decision are read, beside docs/stack.md.
  assert.deepEqual([...read.keys()].sort(), [`docs/decisions/${last}.md`, "docs/stack.md"]);
  assert.equal(fullRow(read).ok, true);
});

test("AC-1643-4: WHEN main's commit holds 2,000 decision files that each hold the word replaces THEN the git read stays linear", unixOnly, async () => {
  const files = { "docs/stack.md": FULL_STACK };
  // Each holds the one word the widened prefilter (#1643) looks for, so every file is read and parsed.
  for (let i = 1; i <= 2000; i++) files[`docs/decisions/${i}-1.md`] = `# Decision ${i}-1\n\n- **Decision:** Item ${i} replaces nothing. ${"x".repeat(2000)}\n- **Originator:** AI pick, not reviewed\n`;
  const last = `${2001}-1`; // built, so the decision-cite check doesn't read it as a cite
  files[`docs/decisions/${last}.md`] = `# Decision ${last}\n\n- **Decision:** Full automation.\n- **Originator:** person\n`;
  const guard = guardCheckout(undefined, files);
  const root = guard.script.replace(/\/\.agents\/.*$/, "");
  const started = performance.now();
  const read = await filesAt(guard.sha, root);
  const took = performance.now() - started;
  assert.ok(took < 15000, `2,000 files: ${Math.round(took)} ms`);
  assert.equal(read.size, 2002, "every file that holds the word is read, beside docs/stack.md");
  assert.equal(fullRow(read).ok, true);
});

test("#1643: WHEN a read file is 5 MB of newlines, header-like lines or bytes that aren't UTF-8 THEN the batch read stays linear and exact", unixOnly, async () => {
  const big = 5_000_000;
  const hostile = {
    "newlines": "replaces\n".repeat(big / 9),
    "lines shaped like cat-file headers": `replaces\n${`${"a".repeat(40)} blob 9\n`.repeat(big / 48)}`,
    "bytes that aren't UTF-8": Buffer.concat([Buffer.from("replaces "), Buffer.alloc(big, 0xff)]),
  };
  for (const [input, text] of Object.entries(hostile)) {
    const guard = guardCheckout(undefined, { "docs/stack.md": FULL_STACK, "docs/decisions/1-1.md": text, "docs/decisions.md": "replaces\n" });
    const root = guard.script.replace(/\/\.agents\/.*$/, "");
    const started = performance.now();
    const read = await filesAt(guard.sha, root);
    const took = performance.now() - started;
    assert.ok(took < 15000, `${input}: ${Math.round(took)} ms`);
    // Read whole, as git holds it: the per-file read gives the same text when the batch can't be split.
    assert.equal(read.get("docs/decisions/1-1.md"), Buffer.from(text).toString("utf8"), input);
    assert.equal(read.get("docs/decisions.md"), "replaces\n", input);
  }
});
