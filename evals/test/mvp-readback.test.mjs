// #4120 AC-4120-3: readback.mjs saves Buy milk to an empty store at the clean final revision, exits, and a new process
// reads it back; the output is sanitized and lists the revisions and each ticket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { checkReadback } from "../../scripts/mvp/readback.mjs";
import { loadRun } from "../../scripts/mvp/run-record.mjs";
import { makeRun } from "./mvp-fixture.mjs";

test("AC-4120-3: a new process reads Buy milk back after the save exits", (t) => {
  const f = makeRun(t);
  const r = checkReadback(loadRun(f.dir));
  assert.equal(r.ok, true, r.text);
  assert.equal(r.final, f.git("rev-parse", "main"));
  assert.match(r.text, /pass · the store starts empty/);
  assert.match(r.text, /process 1 saves and exits 0: MILK_STORE=<empty store> node src\/milk\.mjs add "Buy milk"/);
  assert.match(r.text, /process 2 reads "Buy milk" back: MILK_STORE=<empty store> node src\/milk\.mjs find milk/);
  assert.match(r.text, new RegExp(`Revisions: start ${f.run.start} · plan ${f.run.plan.rev} · final ${r.final}`));
  assert.match(r.text, /- T1 docs\/issues\/001-save-an-item\.md: head [0-9a-f]{40} · merge [0-9a-f]{40} · tests AC-1 "AC-1 saves Buy milk"/);
  assert.ok(!r.text.includes(dirname(f.dir)), "no temp paths in the output");
});

test("AC-4120-3: a final revision without the find step doesn't read it back", (t) => {
  const r = checkReadback(loadRun(makeRun(t, { merges: 1 }).dir));
  assert.equal(r.ok, false);
  assert.match(r.text, /FAIL · process 2 doesn't read "Buy milk" back/);
});
