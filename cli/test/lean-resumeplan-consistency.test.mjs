import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3894 slice 2: reporting a plan mismatch reads issues/references/consistency.md whole, on either host. The shorter
// file still finds a planned journey with no issue, keeps the report read-only and keeps all thirteen checks, and both
// host copies stay identical.
const SOURCE = ".agents/skills/issues/references/consistency.md";
const COPY = ".claude/skills/issues/references/consistency.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The file's UTF-8 bytes on aimain ca1dc10d, the same on both hosts. The task reads no other file.
const BEFORE_BYTES = 7296;

const text = read(SOURCE);
const checks = text.split("\n").filter((l) => /^\d+\. \*\*/.test(l));
const check = (n) => checks.find((l) => l.startsWith(`${n}. **`)) ?? "";

test("AC-12282106-2: WHEN the mismatch report is repeated on both hosts THEN it reads fewer bytes from identical copies", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const p of [SOURCE, COPY]) {
    const bytes = Buffer.byteLength(read(p), "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${p} is ${bytes} B, under ${BEFORE_BYTES} B`);
  }
});

test("AC-12282106-2: WHEN one planned journey has no supporting issue THEN the checks still find the gap", () => {
  assert.ok(check(1).includes("**Every `must` feature** in `features.md` that belongs in this pass has an issue."), "check 1: a feature with no issue");
  assert.ok(check(4).includes("**Every screen** in `design.md` for this pass has a slice that builds it."), "check 4: a screen with no slice");
  assert.ok(check(11).includes("node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md"), "check 11 runs the plan script");
  assert.ok(check(11).includes("Every step in the table has one issue"), "check 11: a step with no issue");
  assert.ok(text.includes("**Done when** every item above has a result for every issue in the pass."));
});

test("AC-12282106-2: WHEN the gap is reported THEN the report stays read-only, in its one shape", () => {
  assert.match(text, /^# Consistency check: read-only, before anything is built$/m);
  assert.ok(text.includes("**Read only:** edit no file, issue or label. The report is your output."));
  assert.ok(text.includes("Checks 12 and 13 each run one read-only script."));
  assert.ok(text.includes("It posts and changes nothing."), "the public-draft check posts nothing");
  assert.ok(text.includes("Reply with only this, under 40 lines."));
  assert.match(text, /^Consistency check · pass <N> · <date> · <k> issues read$/m);
  assert.match(text, /^Clean: <yes \| no>$/m);
  assert.match(text, /^1\. \[<check number>\] <what's wrong, with issue numbers and the doc line> → <new issue \| fix #<n> \| ask the person \(on Full: decide it\)>$/m);
  assert.ok(text.includes("Suggest where each gap goes; the issue writer decides and does it."));
});

test("AC-12282106-2: WHEN the file is shortened THEN all thirteen checks, the reads and the headings stay", () => {
  assert.deepEqual(checks.map((l) => Number(l.match(/^\d+/)[0])), Array.from({ length: 13 }, (_, i) => i + 1));
  for (const [n, s] of [[2, "**Every issue is in the MVP**"], [3, "**Dependencies work:**"], [5, "**Every MVP screen has an approved stage-2 wireframe:**"],
    [6, "**Every floor item**"], [7, "**Acceptance checks:**"], [8, "**No `[NEEDS CLARIFICATION]`**"], [9, "**Every issue has**"],
    [10, "**The pass fence:**"], [12, "check-issue-size.mjs --github"], [13, "check-gate-acs.mjs --github"]]) {
    assert.ok(check(n).includes(s), `check ${n} keeps ${s}`);
  }
  assert.ok(text.includes("node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>"), "check 8's readiness script");
  assert.ok(text.includes("Pass each record to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`"));
  assert.ok(text.includes("Reuse the saved list"));
  for (const s of ["## Read", "## Check", "## Report", "## Public drafts", "check-filing.mjs --repo <owner/name> --draft <draft.json>",
    "**Fix the draft, never the list.**", "`docs/wireframes/index.html`", "`docs/issues/`"]) {
    assert.ok(text.includes(s), `consistency.md still names ${s}`);
  }
});
