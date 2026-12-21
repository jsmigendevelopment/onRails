import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3973 slice 1: bring the market scan back to planning. The scenario: the scan is written but its fact-check is still
// outstanding. The reader needs the return to planning: five lines that name the complaints and the gaps, and that still
// call the scan a draft. Both copies must say so in fewer UTF-8 bytes than ca1dc10d7 (1,254 B), and stay identical.
const COPIES = [".agents/skills/research/references/competitor-scan.md", ".claude/skills/research/references/competitor-scan.md"];
// competitor-scan.md on ca1dc10d75cce115956e478c6485de5b037e2d8a, in UTF-8 bytes, the same in both copies.
const BEFORE_BYTES = 1254;
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** Problems a reader meets on the outstanding fact-check route; an empty list means the answer is there. */
function returnProblems(text) {
  const problems = [];
  const lines = text.split("\n");
  const ret = lines.find((l) => l.startsWith("7. **")) ?? "";
  const check = lines.find((l) => l.startsWith("6. **")) ?? "";
  if (!ret.startsWith("7. **Bring back five lines** for the MVP topic:")) problems.push("no five-line return");
  if (!ret.includes("the top complaints")) problems.push("the return does not name complaints");
  if (!ret.includes("the gaps")) problems.push("the return does not name gaps");
  if (!ret.includes("Say it's a draft until the fact-check is done.")) problems.push("the return does not call the scan a draft");
  if (!check.includes("Until then it's `draft`.")) problems.push("the fact-check step does not hold the draft state");
  if (bytes(text) >= BEFORE_BYTES) problems.push(`${bytes(text)} B, not under ${BEFORE_BYTES} B`);
  return problems;
}

test("AC-1: WHEN the fact check is outstanding THEN the five-line return names complaints and gaps and still marks the scan a draft, under 1,254 B per copy", () => {
  const [source, copy] = COPIES.map(read);
  assert.equal(copy, source, `${COPIES[1]} mirrors ${COPIES[0]}`);
  for (const [i, text] of [source, copy].entries()) {
    assert.deepEqual(returnProblems(text), [], COPIES[i]);
    assert.ok(bytes(text) < BEFORE_BYTES, `${COPIES[i]} is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
    // The steps that feed the return are still there, in order.
    assert.deepEqual([...text.matchAll(/^(\d)\. \*\*/gm)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7], COPIES[i]);
  }
});

test("AC-1 catches: a shorter file that loses the draft instruction or the complaints no longer passes", () => {
  const text = read(COPIES[0]);
  const noDraft = text.replace(" Say it's a draft until the fact-check is done.", "");
  assert.ok(bytes(noDraft) < bytes(text), "the control is shorter");
  assert.deepEqual(returnProblems(noDraft), ["the return does not call the scan a draft"]);
  const noComplaints = text.replace("the top complaints, and ", "");
  assert.deepEqual(returnProblems(noComplaints), ["the return does not name complaints"]);
  assert.deepEqual(returnProblems(text + "x".repeat(BEFORE_BYTES)), [`${bytes(text) + BEFORE_BYTES} B, not under ${BEFORE_BYTES} B`]);
});
