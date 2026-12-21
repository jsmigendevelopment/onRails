// Tests for scripts/lean/pack-lint-days.mjs (#2966, slice 3): the TanStack pack's Worker environment and D1 binding
// lint rules on the lint runs of the day before a rule change and the day from it. Synthetic ESLint JSON only, inline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import pack from "../../stacks/tanstack-start/eslint-rules.js";
import { RULES, cells, packLintDays } from "../../scripts/lean/pack-lint-days.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/pack-lint-days.mjs", import.meta.url));
const CUT = "2026-12-10T12:00:00Z";
const ENV = "local/worker-env-in-handler";
const D1 = "local/d1-bind-no-undefined";
const ON = { rules: { [ENV]: "error", [D1]: ["error"] } };
const ELIGIBLE = ["src/secret-route.ts", "src/modules/hidden/server/db.ts"];

const clean = (file) => ({ filePath: `/app/${file}`, messages: [], errorCount: 0, fatalErrorCount: 0 });
const finding = (file, ruleId) => ({
  filePath: `/app/${file}`,
  messages: [{ ruleId, severity: 2, message: "private message text", line: 1, column: 1 }],
  errorCount: 1,
  fatalErrorCount: 0,
});
const unparsed = (file) => ({
  filePath: `/app/${file}`,
  messages: [{ ruleId: null, fatal: true, severity: 2, message: "Parsing error: private" }],
  errorCount: 1,
  fatalErrorCount: 1,
});
const [A, B] = ELIGIBLE;

/** The AC-19148-3 example: a run a minute before the cut with a Worker env finding, a clean run exactly at the cut,
 * one with the D1 rule off and no results, one with a fatal parse error, and one 24 hours after the cut. */
const EXAMPLE = {
  cut: CUT,
  runs: [
    { at: "2026-12-10T11:59:00Z", config: ON, eligible: ELIGIBLE, results: [finding(A, ENV), clean(B)] },
    { at: CUT, config: ON, eligible: ELIGIBLE, results: [clean(A), clean(B)] },
    { at: "2026-12-10T13:00:00Z", config: { rules: { [ENV]: 2, [D1]: "off" } }, eligible: ELIGIBLE },
    { at: "2026-12-10T14:00:00Z", config: ON, eligible: ELIGIBLE, results: [clean(A), unparsed(B)] },
    { at: "2026-12-11T12:00:00Z", config: ON, eligible: ELIGIBLE, results: [finding(A, ENV), finding(B, D1)] },
  ],
};

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

function file(input, name = "input.json") {
  const dir = tmp("onrails-lean-pack-lint-days-");
  put(dir, name, JSON.stringify(input));
  return join(dir, name);
}

const none = { disabled: 0, missing: 0, fatal: 0 };

test("the measured rules are the pack's own Worker environment and D1 binding rule IDs", () => {
  assert.deepEqual(RULES, [ENV, D1]);
  for (const id of RULES) assert.ok(pack.rules[id.slice(`${pack.meta.name}/`.length)], id);
});

test("AC-19148-3: covered runs with and without findings by rule, with each gap named and the cut run after it", () => {
  const r = packLintDays(EXAMPLE);
  assert.deepEqual(r.rules[ENV].before, {
    runs: 1, covered: 1, withFindings: 1, withoutFindings: 0, findings: 1,
    notCovered: none, coverage: "complete", findingRate: 1,
  });
  // The run exactly at the cut belongs to the day from it. The missing result and the parse error are no clean run.
  assert.deepEqual(r.rules[ENV].after, {
    runs: 3, covered: 1, withFindings: 0, withoutFindings: 1, findings: 0,
    notCovered: { disabled: 0, missing: 1, fatal: 1 }, coverage: "partial", findingRate: 0,
  });
  assert.deepEqual(r.rules[ENV].difference, { findingRate: -1, complete: false });
  assert.deepEqual(r.rules[D1].before, {
    runs: 1, covered: 1, withFindings: 0, withoutFindings: 1, findings: 0,
    notCovered: none, coverage: "complete", findingRate: 0,
  });
  // The rule turned off is disabled, not clean, even though the same run has no results either.
  assert.deepEqual(r.rules[D1].after, {
    runs: 3, covered: 1, withFindings: 0, withoutFindings: 1, findings: 0,
    notCovered: { disabled: 1, missing: 0, fatal: 1 }, coverage: "partial", findingRate: 0,
  });
  assert.equal(r.outside, 1);

  const text = run(file(EXAMPLE));
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, [
    ENV,
    "  before: runs 1, covered 1: with findings 1, without 0, findings 1, finding rate 100%",
    "    not covered: disabled 0, missing 0, fatal 0 (coverage complete)",
    "  after: runs 3, covered 1: with findings 0, without 1, findings 0, finding rate 0%",
    "    not covered: disabled 0, missing 1, fatal 1 (coverage partial)",
    "  difference (after - before): finding rate -100 points (incomplete coverage)",
    D1,
    "  before: runs 1, covered 1: with findings 0, without 1, findings 0, finding rate 0%",
    "    not covered: disabled 0, missing 0, fatal 0 (coverage complete)",
    "  after: runs 3, covered 1: with findings 0, without 1, findings 0, finding rate 0%",
    "    not covered: disabled 1, missing 0, fatal 1 (coverage partial)",
    "  difference (after - before): finding rate +0 points (incomplete coverage)",
    "outside both days: runs 1",
    "",
  ].join("\n"));

  const json = run("--json", file(EXAMPLE));
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(r)));
});

test("an empty period has no evidence: unknown, never zero", () => {
  const r = packLintDays({ cut: CUT, runs: [EXAMPLE.runs[1]] });
  for (const id of RULES) {
    assert.deepEqual(r.rules[id].before, {
      runs: 0, covered: 0, withFindings: 0, withoutFindings: 0, findings: 0,
      notCovered: none, coverage: "none", findingRate: null,
    });
    assert.equal(r.rules[id].after.findingRate, 0);
    assert.deepEqual(r.rules[id].difference, { findingRate: null, complete: false });
  }
  const res = run(file({ cut: CUT, runs: [] }));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`^${ENV}\n  before: runs 0, finding rate unknown \\(no runs\\)\n`));
  assert.match(res.stdout, /  after: runs 0, finding rate unknown \(no runs\)\n/);
  assert.match(res.stdout, /difference \(after - before\): finding rate unknown\n/);
});

test("absent evidence is never a clean run: absent rule, missing file, no eligible files, fatal-only messages", () => {
  const r = packLintDays({ cut: CUT, runs: [
    { at: "2026-12-10T10:00:00Z", config: { rules: { [D1]: 1 } }, eligible: ELIGIBLE, results: [clean(A), clean(B)] },
    { at: "2026-12-10T11:00:00Z", config: ON, eligible: ELIGIBLE, results: [clean(A)] },
    { at: "2026-12-10T11:30:00Z", config: ON, eligible: [], results: [] },
    { at: "2026-12-10T11:45:00Z", config: ON, eligible: [A], results: [{ filePath: A, messages: [{ ruleId: null, fatal: true }] }] },
  ] });
  assert.deepEqual(r.rules[ENV].before.notCovered, { disabled: 1, missing: 2, fatal: 1 });
  assert.equal(r.rules[ENV].before.coverage, "uncovered");
  assert.equal(r.rules[ENV].before.findingRate, null);
  assert.deepEqual(r.rules[D1].before.notCovered, { disabled: 0, missing: 2, fatal: 1 });
  assert.equal(r.rules[D1].before.withoutFindings, 1);
  const res = run(file({ cut: CUT, runs: [{ at: CUT, config: ON, eligible: ELIGIBLE }] }));
  assert.match(res.stdout, /  after: runs 1, covered 0, finding rate unknown \(no covered run\)\n/);
});

test("a finding outside the eligible files, or from another rule, is not credited", () => {
  const r = packLintDays({ cut: CUT, runs: [
    { at: CUT, config: ON, eligible: [A], results: [clean(A), finding(B, ENV), finding("src/x.ts", "no-console")] },
  ] });
  assert.equal(r.rules[ENV].after.withoutFindings, 1);
  assert.equal(r.rules[ENV].after.findings, 0);
  // Windows paths match too.
  const win = packLintDays({ cut: CUT, runs: [
    { at: CUT, config: ON, eligible: [A], results: [{ ...finding(A, D1), filePath: `C:\\app\\${A.replace(/\//g, "\\")}` }] },
  ] });
  assert.equal(win.rules[D1].after.withFindings, 1);
});

test("the day boundaries are half-open: 24 hours before the cut is in, 24 hours after is out", () => {
  const at = (time) => ({ at: time, config: ON, eligible: [A], results: [clean(A)] });
  const r = packLintDays({ cut: CUT, runs: [at("2026-12-09T12:00:00Z"), at("2026-12-09T11:59:59Z"), at("2026-12-11T11:59:59Z")] });
  assert.equal(r.rules[ENV].before.runs, 1);
  assert.equal(r.rules[ENV].after.runs, 1);
  assert.equal(r.outside, 1);
});

test("the report holds counts and rates only, never a file name, message or the input's text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(...args, file(EXAMPLE, "private-name.json"));
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["secret-route", "hidden", "/app", "private", "Parsing", "2026-12"]) {
      assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
    }
  }
});

test("bad input exits 2 naming the field, never echoing its value", () => {
  const ok = { at: CUT, config: ON, eligible: [A], results: [clean(A)] };
  const cases = [
    [{ cut: "2026-12-10 12:00 private", runs: [] }, /^pack-lint-days: cut: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT }, /^pack-lint-days: runs: expected an array\n$/],
    [{ cut: CUT, runs: [{ ...ok, at: "private" }] }, /^pack-lint-days: runs\[0\]\.at: expected an ISO UTC time ending in Z\n$/],
    [{ cut: CUT, runs: [{ ...ok, config: "private" }] }, /^pack-lint-days: runs\[0\]\.config\.rules: expected an object\n$/],
    [{ cut: CUT, runs: [{ ...ok, config: { rules: { [ENV]: "private" } } }] }, /^pack-lint-days: runs\[0\]\.config\.rules: expected a severity/],
    [{ cut: CUT, runs: [{ ...ok, eligible: "private" }] }, /^pack-lint-days: runs\[0\]\.eligible: expected an array/],
    [{ cut: CUT, runs: [{ ...ok, results: "private" }] }, /^pack-lint-days: runs\[0\]\.results: expected the ESLint JSON array\n$/],
    [{ cut: CUT, runs: [{ ...ok, results: [{ filePath: "private" }] }] }, /^pack-lint-days: runs\[0\]\.results\[0\]: expected/],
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
  const bad = file({}, "bad.json");
  put(join(bad, ".."), "bad.json", "{ not json");
  assert.match(run(bad).stderr, /^pack-lint-days: input is not valid JSON\n$/);
});

/** The AC-201221-2 input: the day before has one covered run with two Worker env findings and none for D1; the day from
 * the cut has one run with the D1 rule off and one with no results. */
const CELLS = {
  cut: CUT,
  runs: [
    { at: "2026-12-10T09:00:00Z", config: ON, eligible: ELIGIBLE, results: [finding(A, ENV), finding(B, ENV)] },
    { at: "2026-12-10T13:00:00Z", config: { rules: { [ENV]: "error", [D1]: "off" } }, eligible: ELIGIBLE, results: [clean(A), clean(B)] },
    { at: "2026-12-10T14:00:00Z", config: ON, eligible: ELIGIBLE },
  ],
};
const ENV_ROW = `stack-tanstack-start: ${ENV} (per-rule lint runs, not the whole pack)`;
const D1_ROW = `stack-tanstack-start: ${D1} (per-rule lint runs, not the whole pack)`;

test("AC-201221-2: --cells counts covered runs by rule, two findings as one broke run, and leaves gaps pending", () => {
  const r = packLintDays(CELLS);
  assert.deepEqual(cells(r), [
    { item: ENV_ROW, before: "0 held, 1 broke", after: "pending" },
    { item: `stack-tanstack-start: ${ENV} not covered (not compliance)`, before: "0 disabled, 0 missing, 0 fatal", after: "0 disabled, 1 missing, 0 fatal" },
    { item: D1_ROW, before: "1 held, 0 broke", after: "pending" },
    { item: `stack-tanstack-start: ${D1} not covered (not compliance)`, before: "0 disabled, 0 missing, 0 fatal", after: "1 disabled, 1 missing, 0 fatal" },
  ]);

  // The cells come from the same counts as --json: covered runs without findings held, with findings broke.
  const json = JSON.parse(run("--json", file(CELLS)).stdout);
  for (const [id, row] of [[ENV, ENV_ROW], [D1, D1_ROW]]) {
    const b = json.rules[id].before;
    assert.equal(cells(r).find((c) => c.item === row).before, `${b.withoutFindings} held, ${b.withFindings} broke`);
    assert.equal(b.covered, 1);
  }
  assert.equal(json.rules[ENV].before.findings, 2);

  const out = run("--cells", file(CELLS));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "| Item | Before | After |",
    "|---|---|---|",
    `| ${ENV_ROW} | 0 held, 1 broke | pending |`,
    `| stack-tanstack-start: ${ENV} not covered (not compliance) | 0 disabled, 0 missing, 0 fatal | 0 disabled, 1 missing, 0 fatal |`,
    `| ${D1_ROW} | 1 held, 0 broke | pending |`,
    `| stack-tanstack-start: ${D1} not covered (not compliance) | 0 disabled, 0 missing, 0 fatal | 1 disabled, 1 missing, 0 fatal |`,
    "outside both days: runs 0",
    "",
  ].join("\n"));
});

test("--cells: a disabled rule, a parse error or a day with no runs stays pending; a fully covered day is scored", () => {
  const r = packLintDays({ cut: CUT, runs: [
    { at: "2026-12-10T10:00:00Z", config: { rules: { [ENV]: "error" } }, eligible: [A], results: [clean(A)] },
    { at: "2026-12-10T11:00:00Z", config: ON, eligible: [A], results: [unparsed(A)] },
  ] });
  assert.deepEqual(cells(r).map((c) => [c.before, c.after]), [
    ["pending", "pending"],
    ["0 disabled, 0 missing, 1 fatal", "no runs"],
    ["pending", "pending"],
    ["1 disabled, 0 missing, 1 fatal", "no runs"],
  ]);
  // The same day with every run covering both rules is scored, never pending.
  const full = packLintDays({ cut: CUT, runs: [{ at: CUT, config: ON, eligible: [A], results: [finding(A, D1)] }] });
  assert.deepEqual(cells(full).filter((_, i) => i % 2 === 0).map((c) => c.after), ["1 held, 0 broke", "0 held, 1 broke"]);
  // --cells takes one file and no other flag, and leaks nothing from the input.
  assert.equal(run("--cells", "--json", file(CELLS)).status, 2);
  const res = run("--cells", file(EXAMPLE, "private-name.json"));
  assert.equal(res.status, 0, res.stderr);
  for (const text of ["secret-route", "hidden", "/app", "private", "Parsing", "2026-12"]) {
    assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});
