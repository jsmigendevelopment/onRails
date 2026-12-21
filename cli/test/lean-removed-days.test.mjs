// Tests for scripts/lean/removed-days.mjs (#2968, slice 3): removed tests in the merges of the day before a rule
// change and the day from it. Synthetic base and head test lists only, written inline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { removedDays } from "../../scripts/lean/removed-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/removed-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";

// Three tests at base. The change moves "keeps working" to another file and removes "saves".
const BASE = [
  { title: "keeps working", file: "cli/test/alpha.test.mjs" },
  { title: "saves", file: "cli/test/alpha.test.mjs" },
  { title: "loads", file: "cli/test/alpha.test.mjs" },
];
const MOVED_AND_REMOVED = [
  { title: "keeps working", file: "cli/test/beta.test.mjs" },
  { title: "loads", file: "cli/test/alpha.test.mjs" },
];

/** The AC-191410-3 example: one merge a minute before the cut moves one test and removes a second, one exactly at the
 * cut changes no test, one after the cut lacks its head list, and one 24 hours after the cut falls outside both days. */
const EXAMPLE = {
  cut: CUT,
  merges: [
    { at: "2026-12-10T11:59:00Z", base: BASE, head: MOVED_AND_REMOVED },
    { at: CUT, base: BASE, head: BASE },
    { at: "2026-12-10T13:00:00Z", base: BASE },
    { at: "2026-12-11T12:00:00Z", base: BASE, head: MOVED_AND_REMOVED },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function file(input, name = "input.json") {
  const dir = tmp("onrails-lean-removed-days-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

test("AC-191410-3: a moved test counts as kept and the removed one is one change losing one test, before the cut", () => {
  const r = removedDays(EXAMPLE);
  assert.deepEqual(r.before, {
    merges: 1, measured: 1, unmeasured: 0, coverage: "complete",
    compared: 3, removed: 1, mergesLosingTests: 1, moved: 1,
  });
  // The merge exactly at the cut belongs to the day from it: a measured zero, next to one unmeasured merge.
  assert.deepEqual(r.after, {
    merges: 2, measured: 1, unmeasured: 1, coverage: "partial",
    compared: 3, removed: 0, mergesLosingTests: 0, moved: 0,
  });
  assert.equal(r.outside, 1);
  assert.deepEqual(r.difference, { removed: -1, complete: false });

  const text = run(file(EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    "before: merges 1, measured 1, removed tests 1 (in 1 merges), moved and kept 1, base tests 3",
    "  coverage: complete (0 of 1 merges unmeasured)",
    "after: merges 2, measured 1, removed tests 0 (in 0 merges), moved and kept 0, base tests 3",
    "  coverage: partial (1 of 2 merges unmeasured)",
    "difference (after - before): removed tests -1 (incomplete coverage)",
    "outside both days: merges 1",
    "",
  ].join("\n"));

  const json = run("--json", file(EXAMPLE));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(r)));
});

test("an empty period has no evidence: unknown, never zero", () => {
  const r = removedDays({ cut: CUT, merges: [{ at: CUT, base: BASE, head: MOVED_AND_REMOVED }] });
  assert.deepEqual(r.before, {
    merges: 0, measured: 0, unmeasured: 0, coverage: "none",
    compared: null, removed: null, mergesLosingTests: null, moved: null,
  });
  assert.equal(r.after.removed, 1);
  assert.deepEqual(r.difference, { removed: null, complete: false });

  const res = run(file({ cut: CUT, merges: [] }));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^before: merges 0, removed tests unknown \(no merges\)\n/);
  assert.match(res.stdout, /\nafter: merges 0, removed tests unknown \(no merges\)\n/);
  assert.match(res.stdout, /difference \(after - before\): removed tests unknown\n/);
});

test("a period whose merges all lack a comparison is unmeasured, apart from a measured zero", () => {
  const missing = removedDays({ cut: CUT, merges: [{ at: "2026-12-10T11:00:00Z", head: BASE }, { at: CUT, base: BASE, head: null }] });
  for (const period of [missing.before, missing.after]) {
    assert.equal(period.coverage, "unmeasured");
    assert.equal(period.removed, null);
  }
  // An empty list is a measured snapshot with no tests, not a missing one.
  const zero = removedDays({ cut: CUT, merges: [{ at: "2026-12-10T11:00:00Z", base: [], head: [] }] });
  assert.equal(zero.before.coverage, "complete");
  assert.equal(zero.before.removed, 0);
  assert.match(run(file({ cut: CUT, merges: [{ at: CUT, base: BASE }] })).stdout, /after: merges 1, removed tests unknown \(no measured comparison\)\n/);
});

test("the day boundaries are half-open: 24 hours before the cut is in, 24 hours after is out", () => {
  const r = removedDays({ cut: CUT, merges: [
    { at: "2026-12-09T12:00:00Z", base: BASE, head: MOVED_AND_REMOVED },
    { at: "2026-12-09T11:59:59Z", base: BASE, head: MOVED_AND_REMOVED },
  ] });
  assert.equal(r.before.merges, 1);
  assert.equal(r.outside, 1);
});

test("the report holds counts only, never a test name, path or the input's text", () => {
  const res = run(file(EXAMPLE, "private-name.json"));
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["keeps working", "saves", "loads", "alpha", "beta", "cli/test", "private-name", "2026-12"]) {
    assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input exits 2 naming the field, never echoing its value", () => {
  const cases = [
    [{ cut: "2026-12-10 12:00 private", merges: [] }, /^removed-days: cut: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT }, /^removed-days: merges: expected an array\n$/],
    [{ cut: CUT, merges: [{ at: "private", base: BASE, head: BASE }] }, /^removed-days: merges\[0\]\.at: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT, merges: [{ at: CUT, base: "private text", head: BASE }] }, /^removed-days: merges\[0\]\.base: expected an array/],
    [{ cut: CUT, merges: [{ at: CUT, base: BASE, head: [{ title: "private" }] }] }, /^removed-days: merges\[0\]\.head\[0\]: expected \{ title, file \} strings\n$/],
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
