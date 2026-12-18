// Tests for scripts/lean/compliance-window.mjs (#2574): rule compliance before and after a change, from two saved
// usage.mjs reports. Synthetic reports only, rendered by usage.mjs itself so the format can't drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareCompliance, format, parseRules } from "../../scripts/lean/compliance-window.mjs";
import { emptyCounts, renderSection } from "../../scripts/lean/usage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/compliance-window.mjs", import.meta.url));
const RULE = "review-verdict-present";

/** A saved usage report whose `rule` has the given counts; every other rule stays at zero. */
function report(held, broke, unknown, rule = RULE) {
  const counts = emptyCounts(["build"]);
  counts.rules[rule] = { held, broke, unknown };
  return renderSection(counts, "2026-12-18");
}

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-compliance-");
  put(dir, "before.md", before);
  put(dir, "after.md", after);
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.md"), join(dir, "after.md")], { encoding: "utf8", env: safeEnv() });
}

const rowOf = (rows, rule = RULE) => rows.find((r) => r.rule === rule);

test("AC-2574-1: 2 held, 2 broke, 6 unknown before and 3, 1, 0 after rise from 50% to 75% with unknowns apart", () => {
  const row = rowOf(compareCompliance(report(2, 2, 6), report(3, 1, 0)));
  assert.equal(row.before.compliance, 0.5);
  assert.equal(row.after.compliance, 0.75);
  assert.equal(row.change, 0.25);
  assert.equal(row.before.unknown, 6);
  assert.equal(row.after.unknown, 0);
  const out = run(report(2, 2, 6), report(3, 1, 0));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`^${RULE}: rose from 50% to 75%$`, "m"));
  assert.match(out.stdout, /^ {2}before: 50% \(held 2, broke 2\), unknown 6$/m);
  assert.match(out.stdout, /^ {2}after: 75% \(held 3, broke 1\), unknown 0$/m);
});

test("AC-2574-1: varying one input changes the result, so it isn't constant", () => {
  const row = rowOf(compareCompliance(report(2, 2, 6), report(1, 3, 0)));
  assert.equal(row.after.compliance, 0.25);
  assert.equal(row.change, -0.25);
  assert.match(format([row]), /fell from 50% to 25%/);
  const moreUnknown = rowOf(compareCompliance(report(2, 2, 60), report(3, 1, 0)));
  assert.equal(moreUnknown.before.compliance, 0.5, "unknowns never enter the rate");
  assert.equal(moreUnknown.before.unknown, 60);
});

test("a window with no held or broken outcomes is unmeasured, even with unknowns", () => {
  const row = rowOf(compareCompliance(report(0, 0, 4), report(3, 1, 0)));
  assert.equal(row.before.compliance, null);
  assert.equal(row.change, null);
  const text = format([row]);
  assert.match(text, /no comparison: a window is unmeasured/);
  assert.match(text, /before: unmeasured \(held 0, broke 0\), unknown 4/);
  assert.doesNotMatch(text, /before: 0%/);
});

test("every rule in either report is listed, matched by name", () => {
  const rows = compareCompliance(report(1, 1, 0), report(1, 0, 0));
  assert.deepEqual(rows.map((r) => r.rule), [...parseRules(report(0, 0, 0)).keys()]);
  const extra = report(1, 1, 0).replace("| background-via-registry |", "| new-rule |");
  const mixed = compareCompliance(extra, report(1, 0, 0));
  assert.equal(rowOf(mixed, "new-rule").after.present, false);
  assert.match(format(mixed), /after: not in report/);
});

test("JSON output carries the same numbers", () => {
  const out = run(report(2, 2, 6), report(3, 1, 0), "--json");
  assert.equal(out.status, 0, out.stderr);
  const row = rowOf(JSON.parse(out.stdout));
  assert.deepEqual(row.before, { held: 2, broke: 2, unknown: 6, present: true, compliance: 0.5 });
  assert.deepEqual(row.after, { held: 3, broke: 1, unknown: 0, present: true, compliance: 0.75 });
});

test("bad arguments and a file without a usage section exit 2", () => {
  const bad = run("# Lean core\n\nno usage section here\n", report(1, 0, 0));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^compliance-window: before: no usage section/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "one.md"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, "/nonexistent/a.md", "/nonexistent/b.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /input file not found/);
});
