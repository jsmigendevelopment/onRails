// Tests for scripts/lean/specialist-days.mjs (#2967 slice 3): specialist verdicts at merge time, the day before vs the day from a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { specialistDays } from "../../scripts/lean/specialist-days.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/specialist-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const verdict = (at, sha, word = "approve") => ({ at, body: `Security review: ${word} @ ${sha}\nSecret detail stays private.` });
const pr = (number, head, mergedAt, comments, labels = ["lane:risky"]) => ({ number, head, labels, mergedAt, comments });

function run(input, ...flags) {
  const dir = tmp("onrails-lean-specialist-days-");
  put(dir, "input.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "input.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-19149-3: a stale verdict at merge stays stale when a matching one comes later; a timely one is covered; normal-lane PRs stay outside the denominator", () => {
  const input = {
    cut: CUT,
    prs: [
      // Risky, merged after the cut with only a verdict at an older sha; the matching verdict arrives an hour after the merge.
      pr(101, A, "2026-12-10T15:00:00Z", [verdict("2026-12-10T14:00:00Z", B), verdict("2026-12-10T16:00:00Z", A)]),
      // Risky, merged after the cut with a matching verdict before the merge.
      pr(102, C, "2026-12-10T18:00:00Z", [verdict("2026-12-10T17:00:00Z", C, "request changes")]),
      // Normal lane, no verdict: never in the denominator.
      pr(103, B, "2026-12-10T19:00:00Z", [], ["lane:normal"]),
    ],
  };
  const r = specialistDays(input);
  assert.deepEqual(r.periods.after, { measured: true, risky: 2, covered: 1, stale: 1, none: 0, notRisky: 1, rate: 0.5 });
  assert.deepEqual(r.periods.before, { measured: false, notRisky: 0 });
  assert.equal(r.outside, 0);
  const text = run(input);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^after \[2026-12-10T12:00:00\.000Z, 2026-12-11T12:00:00\.000Z\): risky merges 2, covered 1, stale 1, none 0 \(coverage 50%\); not risky 1$/m);
  assert.match(text.stdout, /^before \[2026-12-09T12:00:00\.000Z, 2026-12-10T12:00:00\.000Z\): unmeasured \(no risky merges\); not risky 0$/m);
  // Counts only: no PR numbers, shas or comment text in either output.
  for (const out of [text.stdout, run(input, "--json").stdout]) {
    assert.doesNotMatch(out, /aaaa|bbbb|cccc|#10[123]|\b10[123]\b|Secret detail|Security review/);
  }
});

test("a verdict stamped at the merge's own instant counts; one a millisecond later does not", () => {
  const at = specialistDays({ cut: CUT, prs: [pr(1, A, "2026-12-10T15:00:00Z", [verdict("2026-12-10T15:00:00Z", A)])] });
  assert.equal(at.periods.after.covered, 1);
  const late = specialistDays({ cut: CUT, prs: [pr(1, A, "2026-12-10T15:00:00Z", [verdict("2026-12-10T15:00:00.001Z", A)])] });
  assert.deepEqual({ covered: late.periods.after.covered, none: late.periods.after.none }, { covered: 0, none: 1 });
});

test("an empty day is unmeasured, never zero coverage, and a day with only normal-lane merges is unmeasured too", () => {
  const none = run({ cut: CUT, prs: [] });
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^before \[[^\]]+\): unmeasured \(no risky merges\); not risky 0$/m);
  assert.match(none.stdout, /^after \[[^\]]+\): unmeasured \(no risky merges\); not risky 0$/m);
  assert.doesNotMatch(none.stdout, /coverage 0%/);
  const normalOnly = specialistDays({ cut: CUT, prs: [pr(5, A, "2026-12-10T09:00:00Z", [], ["lane:normal"])] });
  assert.deepEqual(normalOnly.periods.before, { measured: false, notRisky: 1 });
});

test("a merge exactly at the cut belongs to the after day; one millisecond earlier is the before day; others are outside", () => {
  const at = specialistDays({ cut: CUT, prs: [pr(1, A, CUT, [])] });
  assert.equal(at.periods.before.measured, false);
  assert.deepEqual(at.periods.after, { measured: true, risky: 1, covered: 0, stale: 0, none: 1, notRisky: 0, rate: 0 });
  const edge = specialistDays({ cut: CUT, prs: [pr(1, A, "2026-12-10T11:59:59.999Z", [verdict("2026-12-10T11:00:00Z", A)])] });
  assert.equal(edge.periods.before.covered, 1);
  assert.equal(edge.periods.after.measured, false);
  const far = specialistDays({ cut: CUT, prs: [pr(1, A, "2026-12-11T12:00:00Z", []), pr(2, A, "2026-12-09T11:59:59Z", [])] });
  assert.equal(far.outside, 2);
  assert.equal(far.periods.before.measured, false);
  assert.equal(far.periods.after.measured, false);
});

test("bad input exits 2 and names a field path, never a value", () => {
  const cases = [
    [{ cut: "yesterday", prs: [] }, /^specialist-days: cut: expected an ISO UTC time ending in Z$/m],
    [{ cut: CUT }, /^specialist-days: prs: expected a list$/m],
    [{ cut: CUT, prs: [pr(1, A, "noon", [])] }, /^specialist-days: prs\[0\]\.mergedAt: expected an ISO UTC time/m],
    [{ cut: CUT, prs: [pr(1, A, CUT, [{ at: "later", body: "x" }])] }, /^specialist-days: prs\[0\]\.comments\[0\]\.at: expected/m],
    [{ cut: CUT, prs: [pr(1, A, CUT, []), pr(2, "zz-not-a-sha", CUT, [])] }, /^specialist-days: prs\[1\]\.head: expected a full 40-hex lowercase sha$/m],
    [{ cut: CUT, prs: [pr(1, A, CUT, []), pr(1, B, CUT, [])] }, /^specialist-days: prs\[1\]: repeats prs\[0\]; supply each PR once$/m],
    ["{not json", /^specialist-days: input is not valid JSON$/m],
  ];
  for (const [input, message] of cases) {
    const r = run(input);
    assert.equal(r.status, 2, `${JSON.stringify(input)}: ${r.stdout}`);
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.stderr, /zz-not-a-sha|yesterday|noon|later/);
  }
  const usage = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: specialist-days\.mjs/);
});
