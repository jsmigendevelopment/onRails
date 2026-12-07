// #1643: the prefilter in full-row-main.mjs and the parser's replacedIds() read a "Replaces decision" line the same way.
// AC-1643-n is the issue body's AC-n. A replacement wrapped across two lines, or written with a non-breaking space, is
// read from main's commit and honoured: a replaced row lifts nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { replacedIds } from "../../.agents/skills/coordinate/scripts/full-row.mjs";
import { filesAt, fullRowAt } from "../../.agents/skills/coordinate/scripts/full-row-main.mjs";
import { unixOnly } from "./helpers.mjs";
import { FULL_STACK, guardCheckout, table } from "./full-row-fakes.mjs";

// Made-up file ids, built so the decision-cite check (decision-ids.test.mjs) doesn't read them as cites.
const id = (issue, n = 1) => `${issue}-${n}`;
const fileRow = (text, originator = "person") => `# Decision\n\n- **Decision:** ${text}\n- **Originator:** ${originator}\n`;
const WRAPPED = (target) => `Back to Recommended. Replaces\ndecision ${target}.`;
const NBSP = (target) => `Back to Recommended. Replaces decision ${target}.`;

/** main's commit holding `files`: what fullRowAt() says, and what replacedIds() says over every decision file there. */
function both(files) {
  const guard = guardCheckout(undefined, { "docs/stack.md": FULL_STACK, ...files });
  const root = guard.script.replace(/\/\.agents\/.*$/, "");
  const texts = Object.entries(files).filter(([path]) => path.startsWith("docs/decisions")).map(([, text]) => text);
  return { root, sha: guard.sha, replaced: replacedIds(texts) };
}

/** The person's Full row as a decision file, replaced by a second file whose Decision line is `replace(<its id>)`. */
async function replacedFile(replace) {
  const [full, by] = [id(30), id(31)];
  const { root, sha, replaced } = both({ [`docs/decisions/${full}.md`]: fileRow("Full automation."), [`docs/decisions/${by}.md`]: fileRow(replace(full)) });
  return { full, by, replaced, read: await filesAt(sha, root), row: await fullRowAt(sha, root) };
}

test("AC-1643-1: WHEN a person row naming Full is replaced by a line wrapped across two lines THEN fullRowAt() and replacedIds() give the same answer", unixOnly, async () => {
  const { full, by, replaced, read, row } = await replacedFile(WRAPPED);
  assert.ok(replaced.has(full), "replacedIds() honours the wrapped line");
  assert.ok(read.has(`docs/decisions/${by}.md`), "the prefilter reads the replacing file");
  assert.deepEqual(row.ok, !replaced.has(full));
});

test("AC-1643-2: WHEN the replacement uses a non-breaking space THEN fullRowAt() and replacedIds() give the same answer", unixOnly, async () => {
  const { full, by, replaced, read, row } = await replacedFile(NBSP);
  assert.ok(replaced.has(full), "replacedIds() honours the non-breaking space");
  assert.ok(read.has(`docs/decisions/${by}.md`), "the prefilter reads the replacing file");
  assert.deepEqual(row.ok, !replaced.has(full));
});

test("AC-1643-3: WHEN a person row naming Full is replaced in either of those two ways THEN fullRowAt() says it isn't Full", unixOnly, async () => {
  // Unreplaced, the row counts: the replacement is what takes it away.
  const plain = both({ [`docs/decisions/${id(30)}.md`]: fileRow("Full automation.") });
  assert.equal((await fullRowAt(plain.sha, plain.root)).ok, true, "an unreplaced row counts");
  for (const [shape, replace] of [["wrapped", WRAPPED], ["non-breaking space", NBSP]]) {
    assert.equal((await replacedFile(replace)).row.ok, false, `a file row, ${shape}`);
    // A table row in docs/decisions.md, replaced by a decision file, and by a line under the table.
    const tableRow = table([["1", "This repo runs on Full automation.", "person"]]);
    const byFile = both({ "docs/decisions.md": tableRow, [`docs/decisions/${id(32)}.md`]: fileRow(replace("1")) });
    assert.equal((await fullRowAt(byFile.sha, byFile.root)).ok, false, `a table row replaced by a file, ${shape}`);
    const below = both({ "docs/decisions.md": `${tableRow}\n${replace("1")}\n` });
    assert.equal((await fullRowAt(below.sha, below.root)).ok, false, `a table row replaced under the table, ${shape}`);
  }
});
