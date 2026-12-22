// #4120 AC-4120-2 (builds): built.mjs shows each ticket's product change, a named test per check that passes when
// rerun at the exact head, and an approval by someone other than the builder at that head.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBuilt, tapResults } from "../../scripts/mvp/built.mjs";
import { loadRun } from "../../scripts/mvp/run-record.mjs";
import { makeRun } from "./mvp-fixture.mjs";

test("AC-4120-2: each ticket shows its change, a passing named test per check and approval at its head", (t) => {
  const f = makeRun(t);
  const r = checkBuilt(loadRun(f.dir));
  assert.equal(r.ok, true, r.text);
  const [t1, t2] = f.run.tickets;
  assert.match(r.text, new RegExp(`T1 @ ${t1.head}: product change src/milk\\.mjs; tests test/save\\.test\\.mjs`));
  assert.match(r.text, /T1 AC-1: "AC-1 saves Buy milk" passes/);
  assert.match(r.text, /T2 AC-2: "AC-2 finds Buy milk after reopening" passes/);
  assert.match(r.text, new RegExp(`T2: approved by reviewer-2 \\(builder builder-2\\) at ${t2.head}`));
});

test("AC-4120-2: an approval of another head, or by the builder, is not independent approval at the head", (t) => {
  const wrong = checkBuilt(loadRun(makeRun(t, { approveWrongHead: true }).dir));
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /FAIL · T1: no independent approval at/);
  const f = makeRun(t);
  f.write({ ...f.run, tickets: f.run.tickets.map((x) => ({ ...x, review: { ...x.review, reviewer: x.builder } })) });
  assert.match(checkBuilt(loadRun(f.dir)).text, /FAIL · T2: no independent approval/);
});

test("AC-4120-2: a check with no named test, or a name that doesn't pass at the head, fails", (t) => {
  const f = makeRun(t);
  const [t1, t2] = f.run.tickets;
  f.write({ ...f.run, tickets: [{ ...t1, tests: [] }, { ...t2, tests: [{ check: "AC-2", name: "AC-2 something that never ran" }] }] });
  const r = checkBuilt(loadRun(f.dir));
  assert.equal(r.ok, false);
  assert.match(r.text, /FAIL · T1 AC-1: no named test/);
  assert.match(r.text, /FAIL · T2 AC-2: "AC-2 something that never ran" didn't run/);
});

test("tapResults reads passes and failures by name", () => {
  const r = tapResults("TAP version 13\n# Subtest: a\nok 1 - a\nnot ok 2 - b\n  ---\nok 3 - c # SKIP\n");
  assert.deepEqual([...r], [["a", true], ["b", false], ["c", true]]);
});
