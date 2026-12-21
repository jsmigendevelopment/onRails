import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3894 slice 3: a coordinator returns to a pass whose Gate record row already has both start marks (`ask sent` and
// `audit started`). It reads the intro of references/end-of-pass.md, then "Gate work", on both hosts. The intro no
// longer opens with "At a gate the loop keeps doing the work that needs no person." (steps 4 and 5 already say it).
// The shorter read must keep every required step, tell a broken feature from a missing one, and never send the
// coordinator back to the ask or the audit.
const SOURCE = ".agents/skills/coordinate/references/end-of-pass.md";
const COPY = ".claude/skills/coordinate/references/end-of-pass.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// Measured on aimain 731cd7eb: the resume read (intro + "Gate work") was 1,046 B per host, the whole file 1,657 B.
const BEFORE_RESUME_BYTES = 1046;
const BEFORE_FILE_BYTES = 1657;

const resumeRead = (text) => {
  const startAt = text.indexOf("\n## Start the gate\n");
  const workAt = text.indexOf("\n## Gate work\n");
  assert.ok(startAt > 0 && workAt > startAt, "\"Start the gate\" comes before \"Gate work\"");
  return { intro: text.slice(0, startAt), start: text.slice(startAt, workAt), work: text.slice(workAt) };
};

for (const [host, path] of [["Codex", SOURCE], ["Claude Code", COPY]]) {
  test(`AC-12282106-3: WHEN the same resume is repeated on ${host} THEN the read is shorter and keeps the required steps`, () => {
    const text = read(path);
    const { intro, start, work } = resumeRead(text);
    const resume = intro + work;
    assert.ok(bytes(resume) < BEFORE_RESUME_BYTES, `${path}: resume read ${bytes(resume)} B is under ${BEFORE_RESUME_BYTES} B`);
    assert.ok(bytes(text) < BEFORE_FILE_BYTES, `${path}: file ${bytes(text)} B is under ${BEFORE_FILE_BYTES} B`);
    assert.doesNotMatch(text, /needs no person/, "the repeated opening sentence is gone");

    // The skip-by-mark rule still sends a gate with both marks straight to "Gate work".
    assert.match(intro, /^# End of a pass\n\nSteps 1 to 3 run once per gate: before each, look for its mark; found, skip it\./);
    assert.match(intro, /The ask and the audit never run twice\./);
    assert.match(intro, /Gate record row has `ask sent` and `audit started`\? Go to "Gate work"\./);

    // The ask and the audit are not repeated on the resume path; they stay in "Start the gate" for a fresh gate.
    for (const done of ["2. Send a ⏳ decision", "`ask sent <date>`", "3. Start the gate's audit", "`audit started <date>`"]) {
      assert.ok(start.includes(done), `"Start the gate" keeps ${done}`);
      assert.ok(!resume.includes(done), `the resume read does not repeat ${done}`);
    }

    // Broken versus missing: a broken or slow build is gate work, a missing feature goes to the re-plan.
    assert.match(work, /Feedback that something built is wrong or slow is a `gate` issue; something missing is a `docs\/features\.md` row for the re-plan\./);

    // Every remaining step, in order.
    const rest = [
      "## Gate work",
      "4. Keep the loop on `gate` issues only.",
      "5. No `gate` issue left? Wait.",
      "The next pass starts only once the person has tried this one and the re-plan marks the next `building`.",
      "**On Full automation, don't wait.** Step 2 is an ℹ️ FYI, not a decision;",
      "(`pass-gate.md`, \"On Full automation\"; load it)",
      "**Done when** the next pass is marked `building`, or gate work ran out and the ask is waiting.",
      "The loop never launches.",
    ];
    let at = -1;
    for (const r of rest) {
      const i = work.indexOf(r);
      assert.ok(i > at, `"Gate work" keeps ${r}, in order`);
      at = i;
    }
  });
}

test("AC-12282106-3: WHEN both hosts read the reference THEN the copies are identical", () => {
  assert.equal(read(COPY), read(SOURCE), `${COPY} is a synced copy of ${SOURCE}`);
});
