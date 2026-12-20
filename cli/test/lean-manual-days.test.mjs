// Tests for scripts/lean/manual-days.mjs (#2967 slice 2): manual runs vs page-load claims, the day before vs the day from a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { manualDays } from "../../scripts/lean/manual-days.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/manual-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";
const CLAIM = "Checked it by hand: the page loaded fine.";
const table = (...results) =>
  ["| Input | Expected | Actual | Result |", "|---|---|---|---|", ...results.map((r, i) => `| case ${i} | shown | shown | ${r} |`)].join("\n");
const report = (at, text) => ({ at, text });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-manual-days-");
  put(dir, "input.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "input.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-19149-2: a page-load claim before the cut is one undocumented check; a failed run after it is a failure, never a pass", () => {
  const input = {
    cut: CUT,
    reports: [report("2026-12-10T09:00:00Z", CLAIM), report("2026-12-10T15:00:00Z", table("pass", "fail"))],
  };
  const r = manualDays(input);
  assert.deepEqual(r.periods.before, { measured: true, reports: 1, runs: 0, noRun: 1, pass: 0, fail: 0, unknown: 0 });
  assert.deepEqual(r.periods.after, { measured: true, reports: 1, runs: 1, noRun: 0, pass: 0, fail: 1, unknown: 0 });
  assert.equal(r.outside, 0);
  const text = run(input);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^before \[2026-12-09T12:00:00\.000Z, 2026-12-10T12:00:00\.000Z\): reports 1, documented runs 0 \(pass 0, fail 0, unknown 0\), undocumented checks 1$/m);
  assert.match(text.stdout, /^after \[2026-12-10T12:00:00\.000Z, 2026-12-11T12:00:00\.000Z\): reports 1, documented runs 1 \(pass 0, fail 1, unknown 0\), undocumented checks 0$/m);
  // Counts only: no report text leaks into either output.
  for (const out of [text.stdout, run(input, "--json").stdout]) {
    assert.doesNotMatch(out, /page loaded|case 0|shown/);
  }
});

test("an empty day is unmeasured, never zero runs", () => {
  const r = manualDays({ cut: CUT, reports: [report("2026-12-10T15:00:00Z", table("pass"))] });
  assert.deepEqual(r.periods.before, { measured: false });
  assert.equal(r.periods.after.pass, 1);
  const none = run({ cut: CUT, reports: [] });
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^before \[[^\]]+\): unmeasured \(no reports\)$/m);
  assert.match(none.stdout, /^after \[[^\]]+\): unmeasured \(no reports\)$/m);
});

test("a report exactly at the cut belongs to the after day; one millisecond earlier is the before day", () => {
  const at = manualDays({ cut: CUT, reports: [report(CUT, CLAIM)] });
  assert.deepEqual(at.periods.before, { measured: false });
  assert.equal(at.periods.after.noRun, 1);
  const edge = manualDays({ cut: CUT, reports: [report("2026-12-10T11:59:59.999Z", table("fail"))] });
  assert.equal(edge.periods.before.fail, 1);
  assert.deepEqual(edge.periods.after, { measured: false });
});

test("reports outside both days are counted apart, never credited to a day", () => {
  const r = manualDays({
    cut: CUT,
    reports: [report("2026-12-09T11:59:59Z", table("pass")), report("2026-12-11T12:00:00Z", table("pass"))],
  });
  assert.equal(r.outside, 2);
  assert.deepEqual([r.periods.before.measured, r.periods.after.measured], [false, false]);
  assert.match(run({ cut: CUT, reports: [report("2026-12-01T00:00:00Z", CLAIM)] }).stdout, /^outside both days: 1$/m);
});

test("bad input exits 2 with a field path, never a value", () => {
  assert.match(run({ cut: "yesterday", reports: [] }).stderr, /^manual-days: cut: expected an ISO UTC time/m);
  const at = run({ cut: CUT, reports: [report("noon", CLAIM)] });
  assert.equal(at.status, 2);
  assert.match(at.stderr, /reports\[0\]\.at/);
  assert.doesNotMatch(at.stderr, /noon|page loaded/);
  assert.match(run({ cut: CUT, reports: [{ at: CUT }] }).stderr, /reports\[0\]\.text/);
  assert.match(run({ cut: CUT }).stderr, /reports: expected a list/);
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});
