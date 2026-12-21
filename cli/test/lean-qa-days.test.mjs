// Tests for scripts/lean/qa-days.mjs (#2967 slice 1): QA proof available at each notice, the day before vs the day from a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { cells, qaDays } from "../../scripts/lean/qa-days.mjs";
import { resultEnforcement } from "../../scripts/lean/result-enforcement.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/qa-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const notice = (at, extra = {}) => ({ project: "alpha", issue: 12, sha: SHA, at, ...extra });
const record = (at, result = "pass", extra = {}) => ({ project: "alpha", at, line: `QA: ${result} @ ${SHA}`, ...extra });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-qa-days-");
  put(dir, "input.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "input.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-19149-1: a notice before the first pass is stale, a notice after it is covered", () => {
  const input = {
    cut: CUT,
    notices: [notice("2026-12-10T13:00:00Z"), notice("2026-12-10T15:00:00Z")],
    records: [
      record("2026-12-10T14:00:00Z"),
      // Another project's pass at the same revision, before both notices, must not count.
      record("2026-12-10T12:30:00Z", "pass", { project: "beta" }),
    ],
  };
  const r = qaDays(input);
  assert.deepEqual(r.periods.after, {
    notices: 2,
    covered: 1,
    uncovered: 1,
    reasons: { "no record": 0, "passed later": 1, failed: 0, flaky: 0 },
    measured: true,
    share: 0.5,
  });
  const text = run(input);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^after \[2026-12-10T12:00:00\.000Z, 2026-12-11T12:00:00\.000Z\): notices 2, with QA proof when sent 1, without 1 \(50%\); without proof: passed later 1$/m);
  // Aggregate counts only: no project, issue or sha leaks into either output.
  for (const out of [text.stdout, run(input, "--json").stdout]) {
    assert.doesNotMatch(out, /alpha|beta|#12|aaaaaaa/);
  }
});

test("a pass at an earlier revision or a failure at the notice's own revision earns no credit", () => {
  const r = qaDays({
    cut: CUT,
    notices: [notice("2026-12-09T20:00:00Z", { sha: OTHER }), notice("2026-12-09T21:00:00Z")],
    records: [record("2026-12-09T13:00:00Z"), record("2026-12-09T14:00:00Z", "fail")],
  });
  assert.deepEqual(r.periods.before.reasons, { "no record": 1, "passed later": 0, failed: 0, flaky: 1 });
  assert.equal(r.periods.before.covered, 0);
});

test("an empty day is unmeasured, never zero percent", () => {
  const r = qaDays({ cut: CUT, notices: [notice("2026-12-10T15:00:00Z")], records: [record("2026-12-10T14:00:00Z")] });
  assert.equal(r.periods.before.measured, false);
  assert.equal(r.periods.before.share, null);
  assert.equal(r.periods.before.notices, 0);
  assert.match(run({ cut: CUT, notices: [], records: [] }).stdout, /^before \[[^\]]+\): unmeasured \(no notices\)$/m);
  assert.match(run({ cut: CUT, notices: [], records: [] }).stdout, /^after \[[^\]]+\): unmeasured \(no notices\)$/m);
});

test("a notice exactly at the cut belongs to the after day; a record at the notice's instant is available", () => {
  const r = qaDays({ cut: CUT, notices: [notice(CUT)], records: [record(CUT)] });
  assert.equal(r.periods.before.notices, 0);
  assert.deepEqual([r.periods.after.notices, r.periods.after.covered], [1, 1]);
  // One millisecond before the cut is the last instant of the before day.
  const edge = qaDays({ cut: CUT, notices: [notice("2026-12-10T11:59:59.999Z")], records: [] });
  assert.equal(edge.periods.before.notices, 1);
  assert.equal(edge.periods.before.reasons["no record"], 1);
});

test("notices outside both days are counted apart, never credited to a day", () => {
  const r = qaDays({
    cut: CUT,
    notices: [notice("2026-12-09T11:59:59Z"), notice("2026-12-11T12:00:00Z")],
    records: [record("2026-12-01T00:00:00Z")],
  });
  assert.equal(r.outside, 2);
  assert.equal(r.periods.before.notices + r.periods.after.notices, 0);
});

test("bad input exits 2 with a field path, never a value", () => {
  const short = run({ cut: CUT, notices: [notice(CUT, { sha: "abc1234" })], records: [] });
  assert.equal(short.status, 2);
  assert.match(short.stderr, /notices\.notices\[0\]\.sha/);
  assert.doesNotMatch(short.stderr, /abc1234/);
  assert.match(run({ cut: "yesterday", notices: [], records: [] }).stderr, /^qa-days: cut: expected an ISO UTC time/m);
  assert.match(run({ cut: CUT, notices: [notice("noon")], records: [] }).stderr, /notices\[0\]\.at/);
  assert.match(run({ cut: CUT, notices: [], records: [record(CUT, "pass", { project: "" })] }).stderr, /records\[0\]\.project/);
  assert.match(run({ cut: CUT, notices: [], records: [{ project: "x", at: CUT, line: "QA: ok" }] }).stderr, /qa\.records\[0\]/);
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});

// #3661 slice 3: the Compliance cells. The day before: one notice goes out after its pass, a second before a pass that
// arrives later the same day. The day from the cut has no notices. Fixtures, never real observations.
const LATE_SHA = "c".repeat(40);
const CELLS = {
  cut: CUT,
  notices: [notice("2026-12-09T15:00:00Z"), notice("2026-12-09T16:00:00Z", { issue: 13, sha: LATE_SHA })],
  records: [record("2026-12-09T14:00:00Z"), { project: "alpha", at: "2026-12-09T20:00:00Z", line: `QA: pass @ ${LATE_SHA}` }],
};

/** A temporary Classification and Compliance table in docs/lean-core.md's layout, holding the two cells. */
const table = (before, after) => [
  "## Classification", "", "| Kind | Item | Verdict | Why | Source |", "|---|---|---|---|---|",
  "| skill | qa | enforce | x | — |", "",
  "## Compliance", "", "| Kind | Item | Guard | Guard test | Measure | Before | After |", "|---|---|---|---|---|---|---|",
  `| skill | qa | a guard | a test | a measure | ${before} | ${after} |`, "",
].join("\n");

test("AC-201156-3: proof before one notice and only later for another read 1 held, 1 broke; a day with no notices is pending", () => {
  const r = qaDays(CELLS);
  // The existing JSON totals: the late pass earns no credit, and the empty day is unmeasured, not 0%.
  assert.deepEqual(r.periods.before, {
    notices: 2, covered: 1, uncovered: 1, reasons: { "no record": 0, "passed later": 1, failed: 0, flaky: 0 }, measured: true, share: 0.5,
  });
  assert.equal(r.periods.after.measured, false);
  assert.deepEqual(cells(r), { item: "qa", before: "1 held, 1 broke", after: "pending" });

  const res = run(CELLS, "--cells");
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "qa | 1 held, 1 broke | pending\n");
  const json = run(CELLS, "--json");
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).periods, r.periods);
  assert.deepEqual(resultEnforcement(table(cells(r).before, cells(r).after)).items[0].gaps, ["noAfter"]);
});

test("AC-201156-3: a covered notice on the second day makes its cell 1 held, 0 broke", () => {
  const input = { ...CELLS, notices: [...CELLS.notices, notice("2026-12-10T13:00:00Z")] };
  const r = qaDays(input);
  assert.deepEqual(cells(r), { item: "qa", before: "1 held, 1 broke", after: "1 held, 0 broke" });
  const res = run(input, "--cells");
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "qa | 1 held, 1 broke | 1 held, 0 broke\n");
  for (const text of ["alpha", SHA, LATE_SHA]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  assert.deepEqual(resultEnforcement(table(cells(r).before, cells(r).after)).items[0], { kind: "skill", item: "qa", complete: true, gaps: [] });
});
