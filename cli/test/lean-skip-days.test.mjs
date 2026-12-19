// Tests for scripts/lean/skip-days.mjs (#2968, slice 4): newly skipped tests in the merges of the day before a rule
// change and the day from it. Synthetic TAP pairs only, written inline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { skipDays } from "../../scripts/lean/skip-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/skip-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";

// Node's TAP: the "flaky on Windows" skip was there before the change; "keeps working" becomes skipped by it.
const BEFORE = "TAP version 13\nok 1 - keeps working\nok 2 - flaky on Windows # SKIP windows\nok 3 - saves\n";
const NEW_SKIP = "TAP version 13\nok 1 - keeps working # SKIP later\nok 2 - flaky on Windows # SKIP windows\nok 3 - saves\n";
const OLD_SKIP_ONLY = BEFORE;

/** The AC-191410-4 example: one merge a minute before the cut adds a skip, one exactly at the cut adds none, one
 * after the cut lacks its after run, and one 24 hours after the cut falls outside both days. */
const EXAMPLE = {
  cut: CUT,
  merges: [
    { at: "2026-12-10T11:59:00Z", before: BEFORE, after: NEW_SKIP },
    { at: CUT, before: BEFORE, after: OLD_SKIP_ONLY },
    { at: "2026-12-10T13:00:00Z", before: BEFORE },
    { at: "2026-12-11T12:00:00Z", before: BEFORE, after: NEW_SKIP },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function file(input, name = "input.json") {
  const dir = tmp("onrails-lean-skip-days-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-191410-4: the pre-existing skip is not counted and the new skip lands on the day before the cut", () => {
  const r = skipDays(EXAMPLE);
  assert.deepEqual(r.before, {
    merges: 1, measured: 1, unmeasured: 0, coverage: "complete",
    compared: 3, newlySkipped: 1, mergesAddingSkips: 1, stillSkipped: 1,
  });
  // The merge exactly at the cut belongs to the day from it: a measured zero, next to one unmeasured merge.
  assert.deepEqual(r.after, {
    merges: 2, measured: 1, unmeasured: 1, coverage: "partial",
    compared: 3, newlySkipped: 0, mergesAddingSkips: 0, stillSkipped: 1,
  });
  assert.equal(r.outside, 1);
  assert.deepEqual(r.difference, { newlySkipped: -1, complete: false });

  const text = run(file(EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: merges 1, measured 1, newly skipped 1 (in 1 merges), already skipped 1",
    "  coverage: complete (0 of 1 merges unmeasured)",
    "after: merges 2, measured 1, newly skipped 0 (in 0 merges), already skipped 1",
    "  coverage: partial (1 of 2 merges unmeasured)",
    "difference (after - before): newly skipped -1 (incomplete coverage)",
    "outside both days: merges 1",
    "",
  ].join("\n"));

  const json = run("--json", file(EXAMPLE));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(r)));
});

test("an empty period has no evidence: unknown, never zero", () => {
  const r = skipDays({ cut: CUT, merges: [{ at: CUT, before: BEFORE, after: NEW_SKIP }] });
  assert.deepEqual(r.before, {
    merges: 0, measured: 0, unmeasured: 0, coverage: "none",
    compared: null, newlySkipped: null, mergesAddingSkips: null, stillSkipped: null,
  });
  assert.equal(r.after.newlySkipped, 1);
  assert.deepEqual(r.difference, { newlySkipped: null, complete: false });

  const res = run(file({ cut: CUT, merges: [] }));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^before: merges 0, newly skipped unknown \(no merges\)\n/);
  assert.match(res.stdout, /\nafter: merges 0, newly skipped unknown \(no merges\)\n/);
  assert.match(res.stdout, /difference \(after - before\): newly skipped unknown\n/);
});

test("a period whose merges all lack a comparison is unmeasured, apart from a measured zero", () => {
  const missing = skipDays({ cut: CUT, merges: [{ at: "2026-12-10T11:00:00Z", after: NEW_SKIP }, { at: CUT, before: BEFORE, after: null }] });
  for (const period of [missing.before, missing.after]) {
    assert.equal(period.coverage, "unmeasured");
    assert.equal(period.newlySkipped, null);
  }
  const zero = skipDays({ cut: CUT, merges: [{ at: "2026-12-10T11:00:00Z", before: BEFORE, after: OLD_SKIP_ONLY }] });
  assert.equal(zero.before.coverage, "complete");
  assert.equal(zero.before.newlySkipped, 0);
  assert.match(run(file({ cut: CUT, merges: [{ at: CUT, before: BEFORE }] })).stdout, /after: merges 1, newly skipped unknown \(no measured comparison\)\n/);
});

test("the day boundaries are half-open: 24 hours before the cut is in, 24 hours after is out", () => {
  const r = skipDays({ cut: CUT, merges: [
    { at: "2026-12-09T12:00:00Z", before: BEFORE, after: NEW_SKIP },
    { at: "2026-12-09T11:59:59Z", before: BEFORE, after: NEW_SKIP },
  ] });
  assert.equal(r.before.merges, 1);
  assert.equal(r.outside, 1);
});

test("the report holds counts only, never a test name or the input's text", () => {
  const res = run(file(EXAMPLE, "private-name.json"));
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["keeps working", "flaky", "windows", "saves", "private-name", "2026-12"]) {
    assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input exits 2 naming the field, never echoing its value", () => {
  const cases = [
    [{ cut: "2026-12-10 12:00 private", merges: [] }, /^skip-days: cut: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT }, /^skip-days: merges: expected an array\n$/],
    [{ cut: CUT, merges: [{ at: "private", before: BEFORE, after: BEFORE }] }, /^skip-days: merges\[0\]\.at: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT, merges: [{ at: CUT, before: "private text", after: BEFORE }] }, /^skip-days: merges\[0\]\.before: no TAP test lines/],
    [{ cut: CUT, merges: [{ at: CUT, before: BEFORE, after: 7 }] }, /^skip-days: merges\[0\]\.after: expected TAP text/],
  ];
  for (const [input, message] of cases) {
    const res = run(file(input));
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, message);
    assert.doesNotMatch(res.stderr, /private/);
  }
  assert.equal(run().status, 2);
  assert.equal(run("--bogus").status, 2);
  assert.equal(run("/nowhere/input.json").status, 2);
});
