// #4120 AC-4120-2 (landings): merged.mjs finds two new first-parent merges in order on disposable local main, each
// with its approved head as second parent. A missing second landing leaves the run incomplete.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMerged } from "../../scripts/mvp/merged.mjs";
import { loadRun } from "../../scripts/mvp/run-record.mjs";
import { makeRun } from "./mvp-fixture.mjs";

test("AC-4120-2: two first-parent merges in order, each with its approved head as second parent", (t) => {
  const f = makeRun(t);
  const r = checkMerged(loadRun(f.dir));
  assert.equal(r.ok, true, r.text);
  assert.equal(r.merges.length, 2);
  const [t1, t2] = f.run.tickets;
  assert.match(r.text, new RegExp(`T1: first-parent merge 1 [0-9a-f]{40}, second parent ${t1.head} = approved head`));
  assert.match(r.text, new RegExp(`T2: first-parent merge 2 [0-9a-f]{40}, second parent ${t2.head} = approved head`));
});

test("AC-4120-2: a missing second landing leaves the run incomplete", (t) => {
  const r = checkMerged(loadRun(makeRun(t, { merges: 1 }).dir));
  assert.equal(r.ok, false);
  assert.equal(r.incomplete, true);
  assert.match(r.text, /incomplete · T2 hasn't landed on main: the run is incomplete/);
});

test("AC-4120-2: merges in the wrong order, or of an unapproved head, fail", (t) => {
  const f = makeRun(t);
  f.write({ ...f.run, tickets: [...f.run.tickets].reverse() });
  const r = checkMerged(loadRun(f.dir));
  assert.equal(r.ok, false);
  assert.match(r.text, /FAIL · T2: merge 1 [0-9a-f]{40} has second parent [0-9a-f]{40}, not the approved head/);
  assert.match(checkMerged(loadRun(makeRun(t, { approveWrongHead: true }).dir)).text, /FAIL · T1: merge 1/);
});

test("AC-4120-2: a fast-forward landing is no merge, so the run is incomplete", (t) => {
  const f = makeRun(t, { merges: 1 });
  f.git("merge", "-q", "--ff-only", f.run.tickets[1].head);
  assert.equal(checkMerged(loadRun(f.dir)).incomplete, true);
});
