import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3894 slice 3: returning to a pass whose Gate record row has both start marks reads the intro and "## Gate work" of
// coordinate/references/end-of-pass.md, on either host. The shorter read still tells a broken feature from a missing
// one, never repeats the ask or the audit, and both host copies stay identical.
const SOURCE = ".agents/skills/coordinate/references/end-of-pass.md";
const COPY = ".claude/skills/coordinate/references/end-of-pass.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain ca1dc10d, the same on both hosts: the whole file, and the resume read (intro plus "## Gate work").
const BEFORE_FILE_BYTES = 1657;
const BEFORE_RESUME_BYTES = 1046;

const resumeOf = (doc) => {
  const startAt = doc.indexOf("\n## Start the gate\n");
  const workAt = doc.indexOf("\n## Gate work\n");
  assert.ok(startAt > 0 && workAt > startAt, "\"Start the gate\" comes before \"Gate work\"");
  return { start: doc.slice(startAt, workAt), resume: doc.slice(0, startAt) + doc.slice(workAt) };
};
const text = read(SOURCE);
const { start, resume } = resumeOf(text);

test("AC-12282106-3: WHEN the return to a gate is repeated on both hosts THEN it reads fewer bytes from identical copies", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const p of [SOURCE, COPY]) {
    const doc = read(p);
    assert.ok(bytes(doc) < BEFORE_FILE_BYTES, `${p} is ${bytes(doc)} B, under ${BEFORE_FILE_BYTES} B`);
    const r = resumeOf(doc).resume;
    assert.ok(bytes(r) < BEFORE_RESUME_BYTES, `${p}'s resume read is ${bytes(r)} B, under ${BEFORE_RESUME_BYTES} B`);
  }
});

test("AC-12282106-3: WHEN both marks already exist THEN the read tells broken from missing and repeats neither the ask nor the audit", () => {
  assert.ok(resume.includes("Gate record row has `ask sent` and `audit started`? Go to \"Gate work\"."));
  assert.ok(resume.includes("The ask and the audit never run twice."));
  assert.ok(resume.includes("Feedback that something built is wrong or slow is a `gate` issue; something missing is a `docs/features.md` row for the re-plan."));
  for (const done of ["2. Send a ⏳ decision", "3. Start the gate's audit", "`ask sent <date>`", "`audit started <date>`"]) {
    assert.ok(start.includes(done), `"Start the gate" keeps ${done}`);
    assert.ok(!resume.includes(done), `the resume read skips ${done}`);
  }
});

test("AC-12282106-3: WHEN the read is shortened THEN every required step, heading and destination stays", () => {
  assert.ok(text.startsWith("# End of a pass\n\nAt a gate the loop does the work that needs no person."));
  assert.ok(resume.includes("Steps 1 to 3 run once per gate: before each, look for its mark; found, skip it."));
  let at = -1;
  for (const s of ["4. Keep the loop on `gate` issues only.", "5. No `gate` issue left? Wait.", "**On Full automation, don't wait.**",
    "**Done when** the next pass is marked `building`, or gate work ran out and the ask is waiting.",
    "The loop never launches."]) {
    const i = resume.indexOf(s);
    assert.ok(i > at, `the resume read keeps ${s}, in order`);
    at = i;
  }
  for (const s of ["## Start the gate", "## Gate work", "Load `../../../docs/pyramid/references/pass-gate.md`.", "1. Mark the pass `gate`",
    "`docs/state.md`", "`qa`", "\"On Full automation\""]) {
    assert.ok(text.includes(s), `end-of-pass.md still names ${s}`);
  }
});
