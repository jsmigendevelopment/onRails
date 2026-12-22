// #4120 AC-4120-1 and the replay: prove.mjs links the clean start, session, elapsed time and checked plan to both
// original ready tickets, and replays the whole saved run with live and replay times kept apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkStart, replay } from "../../scripts/mvp/prove.mjs";
import { loadRun } from "../../scripts/mvp/run-record.mjs";
import { makeRun } from "./mvp-fixture.mjs";

const PROVE = new URL("../../scripts/mvp/prove.mjs", import.meta.url).pathname;

test("AC-4120-1: a clean start, session, time and checked plan link to both original ready tickets", (t) => {
  const f = makeRun(t);
  const r = checkStart(loadRun(f.dir));
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, new RegExp(`clean start ${f.run.start}`));
  assert.match(r.text, /session planner-session/);
  assert.match(r.text, /live run: 2400 s/);
  assert.match(r.text, /passes plan-passes\.mjs pass 5/);
  assert.match(r.text, /T1 docs\/issues\/001-save-an-item\.md = plan task T1: 1 check\(s\), paths src\/milk\.mjs, test\/save\.test\.mjs/);
  assert.match(r.text, /T2 docs\/issues\/002-find-after-reopen\.md = plan task T2/);
  assert.match(r.text, /save \(T1\) comes before reopen \(T2\), which is blocked by it/);
  assert.match(r.text, /sharing is deferred and in no milestone-1 task/);
});

test("AC-4120-1: a start that already holds a planned file is not clean", (t) => {
  const r = checkStart(loadRun(makeRun(t, { dirtyStart: true }).dir));
  assert.equal(r.ok, false);
  assert.match(r.text, /already has src\/milk\.mjs/);
});

test("AC-4120-1: an original ticket that differs from the plan, or wasn't kept, fails", (t) => {
  const f = makeRun(t);
  writeFileSync(join(f.dir, "originals", "001-save-an-item.md"), "# 001 Save an item\nStatus: in-progress\nPlan: T1\nFiles: src/milk.mjs\n\n## Acceptance\n- [ ] AC-9: other\n");
  rmSync(join(f.dir, "originals", "002-find-after-reopen.md"));
  const r = checkStart(loadRun(f.dir));
  assert.equal(r.ok, false);
  assert.match(r.text, /T1 docs\/issues\/001-save-an-item\.md: status is in-progress, not ready; its checks differ from the plan's; its paths differ/);
  assert.match(r.text, /T2 docs\/issues\/002-find-after-reopen\.md: the original ticket wasn't kept/);
});

test("AC-4120-1: sharing in a milestone-1 task, or reopen ahead of save, fails", (t) => {
  const shared = checkStart(loadRun(makeRun(t, { sharedTask: true }).dir));
  assert.match(shared.text, /FAIL · sharing isn't deferred, or a milestone-1 task builds it/);
  const f = makeRun(t);
  f.write({ ...f.run, tickets: [...f.run.tickets].reverse() });
  assert.match(checkStart(loadRun(f.dir)).text, /FAIL · no save ticket ahead of a reopen ticket/);
});

test("the replay runs every check and reports the live and replay times separately", (t) => {
  const f = makeRun(t);
  const r = replay(loadRun(f.dir));
  assert.equal(r.ok, true, r.text);
  assert.equal(r.live, 2400);
  assert.ok(r.replaySeconds < 300);
  assert.match(r.text, /Live run: 2400 s · replay: \d+\.\d s \(under 300 s\)/);
  for (const part of ["AC-4120-1", "Builds", "Landings", "Read back"]) assert.match(r.text, new RegExp(part));
});

test("the CLI exits 1 for an incomplete run and 2 for a missing record", (t) => {
  const f = makeRun(t, { merges: 1 });
  const r = spawnSync(process.execPath, [PROVE, f.dir], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /incomplete · T2 hasn't landed/);
  const none = spawnSync(process.execPath, [PROVE, join(f.dir, "nowhere")], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /no run\.json/);
});
