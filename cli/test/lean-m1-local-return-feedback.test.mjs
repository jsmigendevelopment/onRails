// #3996 slice 2: back's feedback reference is shorter in place, and still sorts the person's feedback the same way:
// a problem (something wrong or slow in what's built) becomes an issue the loop fixes in the current pass, an idea
// (something missing) becomes a docs/features.md row the next re-plan places, and a routine return never loads it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const REF = "back/references/feedback.md";
// The reference's UTF-8 bytes at the starting revision (origin/aimain 8f6d3dee), the same on both mirrors.
const BYTES_BEFORE = 642;

const read = (root, path) => readFileSync(join(ROOT, root, path), "utf8");

/** The numbered steps of the reference, in order: [number, bold label, body]. */
function steps(text) {
  return [...text.matchAll(/^(\d+)\. \*\*([^*]+)\*\*(.*)$/gm)].map((m) => [Number(m[1]), m[2], m[3]]);
}

/**
 * Sort one point the way the reference says: the step whose rule names the point's kind ("wrong or slow" for a
 * problem, "missing" for an idea) decides where it goes. Returns that step's body, or null when no step claims it.
 */
function sort(text, point) {
  const kinds = { slow: /wrong or slow/, wrong: /wrong or slow/, missing: /missing/ };
  const kind = Object.keys(kinds).find((k) => point.includes(k));
  if (!kind) return null;
  const hit = steps(text).filter(([n, , body]) => n > 1 && kinds[kind].test(body));
  assert.equal(hit.length, 1, `exactly one step claims a ${kind} point`);
  return hit[0][2];
}

test("AC-12211139013-2: WHEN the owner reports a slow screen and a missing feature THEN the first goes to an issue in this pass and the second to the next plan, while routine returns skip this read", () => {
  const texts = MIRRORS.map((root) => read(root, REF));
  assert.equal(texts[0], texts[1], "the two copies are byte-identical");
  for (const root of MIRRORS) {
    const text = read(root, REF);

    // Shorter in place: a net reduction against the starting revision.
    const after = Buffer.byteLength(text, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/${REF} is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);

    // Heading and the full procedure, in order.
    assert.match(text, /^# \/back: sort the person's feedback\n/, `${root}: the heading stays`);
    assert.deepEqual(steps(text).map(([n, label]) => [n, label]), [
      [1, "Sort each point:"],
      [2, "A problem."],
      [3, "An idea."],
    ], `${root}: sort, then problem, then idea`);

    // A slow screen is a current defect: one issue, built in this pass.
    const slow = sort(text, "the settings screen is slow");
    assert.match(slow, /open `issues` and write one issue for it/, `${root}: a slow screen becomes an issue`);
    assert.match(slow, /the loop builds the fix in the current pass \(labelled `gate` while a gate runs\)/, `${root}: fixed in this pass`);
    assert.doesNotMatch(slow, /features\.md|re-plan/, `${root}: a slow screen is not filed as an idea`);

    // A missing feature is an idea: a features.md row the next plan places, never an issue now.
    const missing = sort(text, "the export feature is missing");
    assert.match(missing, /add a row to `docs\/features\.md`, and the next re-plan places it/, `${root}: a missing feature goes to the next plan`);
    assert.doesNotMatch(missing, /issue|current pass/, `${root}: an idea is not filed as a current defect`);

    // The link to the issues skill still resolves from the reference's folder.
    const links = [...text.matchAll(/`(\.\.\/[^`\s]+)`/g)].map((m) => m[1]);
    assert.deepEqual(links, ["../../issues/SKILL.md"], `${root}: the issues link stays`);
    for (const link of links) assert.ok(existsSync(join(ROOT, root, dirname(REF), link)), `${root}: ${link} resolves`);

    // Routine returns skip this read: the reference says so, and back's References row loads it for feedback only.
    assert.match(text, /only when the person reports a problem or an idea/, `${root}: loaded for feedback only`);
    assert.match(text, /a routine return never loads it/, `${root}: a routine return never loads it`);
    assert.match(text, /Then return to step 8\./, `${root}: control goes back to step 8`);
    const entry = read(root, "back/SKILL.md");
    assert.match(entry, /\| `references\/feedback\.md` \| Feedback only \(step 8\)[^|]*Never for a routine return\. \|/, `${root}: back's index skips it on a routine return`);
  }
});
