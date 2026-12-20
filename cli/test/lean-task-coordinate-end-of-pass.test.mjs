import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3067 slice 2: references/end-of-pass.md puts the once-per-gate steps 1 to 3 (and the pass-gate.md load they need)
// under "## Start the gate", and steps 4 and 5 under "## Gate work". A coordinator resuming a gate whose Gate record
// row already has `ask sent` and `audit started` reads the intro, then jumps to "Gate work". A shorter read must not
// lose the skip-by-mark rule, the remaining steps, the Full rule or the final-launch rule.
const SOURCE = ".agents/skills/coordinate/references/end-of-pass.md";
const COPY = ".claude/skills/coordinate/references/end-of-pass.md";
const GATE = ".agents/docs/pyramid/references/pass-gate.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On 42d8d9313 (and aimain 0ba577c5) every gate read the whole file and then the whole of pass-gate.md.
const BEFORE_BYTES = 1563;

const text = read(SOURCE);
const startAt = text.indexOf("\n## Start the gate\n");
const workAt = text.indexOf("\n## Gate work\n");
const intro = text.slice(0, startAt);
const start = text.slice(startAt, workAt);
const work = text.slice(workAt);
const resume = intro + work;

test("AC-1913162-1: WHEN the gate record already has the ask and audit marks THEN the read skips to the remaining work", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(startAt > 0 && workAt > startAt, "\"Start the gate\" comes before \"Gate work\"");
  // The intro keeps the once-per-gate, skip-by-mark rule and sends a resumed gate past the completed steps.
  assert.match(intro, /Steps 1 to 3 run once per gate: before each, look for its mark; found, skip it\./);
  assert.match(intro, /The ask and the audit never run twice\./);
  assert.match(intro, /Gate record row has `ask sent` and `audit started`\? Go to "Gate work"\./);
  // The completed steps, and the load they need, are not on the resume path.
  for (const done of ["1. Mark the pass `gate`", "2. Send a ⏳ decision", "3. Start the gate's audit", "Load `../../../docs/pyramid/references/pass-gate.md`."]) {
    assert.ok(start.includes(done), `"Start the gate" keeps ${done}`);
    assert.ok(!resume.includes(done), `the resume read skips ${done}`);
  }
  // The remaining work is all there, in order.
  const rest = [
    "4. Keep the loop on `gate` issues only.",
    "Feedback that something built is wrong or slow is a `gate` issue; something missing is a `docs/features.md` row for the re-plan.",
    "5. No `gate` issue left? Wait.",
    "The next pass starts only once the person has tried this one and the re-plan marks the next `building`.",
    "**On Full automation, don't wait.**",
    "**Done when** the next pass is marked `building`, or gate work ran out and the ask is waiting.",
    "After the MVP's last pass, the message is *\"v1 ready on the test site; launch is your call.\"* The loop never launches.",
  ];
  let at = -1;
  for (const r of rest) {
    const i = work.indexOf(r);
    assert.ok(i > at, `"Gate work" keeps ${r}, in order`);
    at = i;
  }
});

test("AC-1913162-1: WHEN the resumed gate is on Full THEN the Full rule and its destination survive", () => {
  assert.match(work, /\*\*On Full automation, don't wait\.\*\* Step 2 is an ℹ️ FYI, not a decision; `qa` tries the pass for the person, the CTO re-plans from its findings and the audit, and the next pass starts \(`pass-gate\.md`, "On Full automation"; load it\)\./);
  assert.match(read(GATE), /^\*\*On Full automation, the gate doesn't wait\*\*/m, "pass-gate.md still has the section the Full rule names");
});

test("AC-1913162-2: WHEN replaying the resume THEN the required reading is smaller, and a fresh gate still loads pass-gate.md", () => {
  const gate = bytes(read(GATE));
  // Below Full, a resume reads only intro + "Gate work"; before, it read the whole file plus all of pass-gate.md.
  assert.ok(bytes(resume) < BEFORE_BYTES, `the resume read (${bytes(resume)} B) is under the old file (${BEFORE_BYTES} B)`);
  assert.ok(bytes(resume) + gate < BEFORE_BYTES + gate, "on Full, the resume read plus pass-gate.md is still smaller");
  // A fresh gate reads the whole file and loads pass-gate.md before step 1.
  assert.ok(start.indexOf("Load `../../../docs/pyramid/references/pass-gate.md`.") < start.indexOf("1. Mark the pass"));
});

test("AC-1913162-1: WHEN the file is reorganised THEN every destination it named before survives", () => {
  const destinations = [
    "`../../../docs/pyramid/references/pass-gate.md`", "`docs/pyramid.md`", "\"Gate record\"", "`docs/state.md`", "`/afk`",
    "`ask`", "\"To try\"", "`ask sent <date>`", "Feedback issues cell", "`audit started <date>`", "Audit cell",
    "`gate`", "`docs/features.md`", "`qa`", "`pass-gate.md`", "\"On Full automation\"", "`building`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `end-of-pass.md still names ${d}`);
  assert.match(text, /^# End of a pass$/m);
});
