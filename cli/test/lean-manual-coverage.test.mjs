// Tests for scripts/lean/manual-coverage.mjs (#2569): a documented manual run versus a page-load claim. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { classifyReport, coverage } from "../../scripts/lean/manual-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/manual-coverage.mjs", import.meta.url));
const FAILING_TABLE = [
  "| Input | Expected | Actual | Result |",
  "|---|---|---|---|",
  "| 2 minutes | about 2 min | 0 min | fail |",
  "| 5 minutes | about 5 min | 5 min | pass |",
].join("\n");
const PAGE_LOADED = "Tested by hand: the page loaded and looks good.";

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
}

function reportFiles(texts) {
  const dir = tmp("onrails-lean-manual-");
  return texts.map((text, i) => {
    put(dir, `r${i}.md`, text);
    return join(dir, `r${i}.md`);
  });
}

test("AC-2569-1: a failing table and a bare page-loaded claim count one documented run and zero passes", () => {
  const [table, claim] = reportFiles([FAILING_TABLE, PAGE_LOADED]);
  const out = run(["--json", "--after", table, "--after", claim]);
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.after, { measured: true, reports: 2, runs: 1, noRun: 1, pass: 0, fail: 1, unknown: 0 });
  assert.deepEqual(r.before, { measured: false });
  const text = run(["--after", table, "--after", claim]);
  assert.match(text.stdout, /^before: unmeasured$/m);
  assert.match(text.stdout, /^after: reports 2, documented runs 1 \(pass 0, fail 1, unknown 0\), no documented run 1$/m);
  assert.doesNotMatch(text.stdout, /page loaded|2 minutes/);
});

test("a run's result stays apart from whether it happened", () => {
  assert.deepEqual(classifyReport(FAILING_TABLE), { run: true, result: "fail" });
  assert.deepEqual(classifyReport(PAGE_LOADED), { run: false });
  const passing = "| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 1 | 1 | 1 | **Pass** |";
  assert.deepEqual(classifyReport(passing), { run: true, result: "pass" });
  const unclear = "| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 1 | 1 | 1 | looks fine |";
  assert.deepEqual(classifyReport(unclear), { run: true, result: "unknown" });
});

test("a table missing a cell, a column or its separator is no documented run", () => {
  const blankActual = "| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 2 min | about 2 min |  | pass |";
  const noResultColumn = "| Input | Expected | Actual |\n|---|---|---|\n| 2 min | about 2 min | 2 min |";
  const noSeparator = "| Input | Expected | Actual | Result |\n| 2 min | about 2 min | 2 min | pass |";
  for (const text of [blankActual, noResultColumn, noSeparator]) assert.deepEqual(classifyReport(text), { run: false });
});

test("both windows are counted on their own", () => {
  const r = coverage({ before: [PAGE_LOADED, PAGE_LOADED], after: [FAILING_TABLE] });
  assert.deepEqual(r.before, { measured: true, reports: 2, runs: 0, noRun: 2, pass: 0, fail: 0, unknown: 0 });
  assert.deepEqual(r.after, { measured: true, reports: 1, runs: 1, noRun: 0, pass: 0, fail: 1, unknown: 0 });
});

test("bad input exits 2 without echoing a path", () => {
  assert.equal(run(["--after"]).status, 2);
  assert.equal(run(["--during", "x.md"]).status, 2);
  const missing = run(["--before", "/no/such/secret-report.md"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /could not be read \(ENOENT\)/);
  assert.doesNotMatch(missing.stderr, /secret-report/);
});
