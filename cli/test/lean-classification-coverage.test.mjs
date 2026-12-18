// Tests for scripts/lean/classification-coverage.mjs (#2515): every inventory item classified exactly once. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkCoverage, format } from "../../scripts/lean/classification-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/classification-coverage.mjs", import.meta.url));
const item = (kind, name) => ({ kind, name });
const row = (kind, name, decision = "keep", reason = "synthetic reason") => ({ kind, name, decision, reason });
const INVENTORY = { items: [item("skill", "alpha"), item("section", "Beta"), item("rule", "1"), item("rule", "2")] };
const COMPLETE = { rows: [row("skill", "alpha"), row("section", "Beta", "cut"), row("rule", "1", "enforce"), row("rule", "2")] };

function run(inventory, classification, ...flags) {
  const dir = tmp("onrails-lean-cov-");
  put(dir, "inv.json", JSON.stringify(inventory));
  put(dir, "rows.json", typeof classification === "string" ? classification : JSON.stringify(classification));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "inv.json"), join(dir, "rows.json")], { encoding: "utf8", env: safeEnv() });
}

test("a complete classification passes and the CLI exits zero", () => {
  const r = checkCoverage(INVENTORY, COMPLETE);
  assert.equal(r.ok, true);
  assert.deepEqual(r.counts, { items: 4, rows: 4, classified: 4, missing: 0, repeated: 0, unmatched: 0, invalid: 0 });
  const out = run(INVENTORY, COMPLETE);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ok: every item is classified exactly once$/m);
});

test("an omitted rule and a duplicate row fail even when the total counts match", () => {
  const rows = { rows: [row("skill", "alpha"), row("section", "Beta"), row("rule", "1"), row("rule", "1", "cut")] };
  const r = checkCoverage(INVENTORY, rows);
  assert.equal(r.counts.rows, r.counts.items);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["rule:2"]);
  assert.deepEqual(r.repeated, [{ item: "rule:1", rows: [2, 3] }]);
  const out = run(INVENTORY, rows);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^missing: rule:2$/m);
  assert.match(out.stdout, /^repeated: rule:1 \(rows 2, 3\)$/m);
});

test("a skill and a section with the same name stay distinct", () => {
  const inventory = { items: [item("skill", "build"), item("section", "build")] };
  assert.equal(checkCoverage(inventory, { rows: [row("skill", "build"), row("section", "build")] }).ok, true);
  const r = checkCoverage(inventory, { rows: [row("skill", "build"), row("skill", "build")] });
  assert.deepEqual(r.missing, ["section:build"]);
  assert.deepEqual(r.repeated, [{ item: "skill:build", rows: [0, 1] }]);
});

test("rows with no matching item are reported as unmatched", () => {
  const r = checkCoverage(INVENTORY, { rows: [...COMPLETE.rows, row("rule", "99"), row("section", "alpha")] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.unmatched, [{ row: 4, item: "rule:99" }, { row: 5, item: "section:alpha" }]);
});

test("each row needs exactly one of keep, enforce or cut and a nonempty reason", () => {
  const rows = { rows: [row("skill", "alpha", "keep,cut"), row("section", "Beta", ["keep"]), row("rule", "1", "enforce", "  "), item("rule", "2")] };
  const r = checkCoverage(INVENTORY, rows);
  assert.equal(r.ok, false);
  assert.equal(r.counts.missing, 0);
  assert.deepEqual(r.invalid.map((i) => i.row), [0, 1, 2, 3]);
  assert.match(r.invalid[2].problem, /^reason must be nonempty$/);
  assert.match(r.invalid[3].problem, /decision must be exactly one of keep, enforce, cut; reason must be nonempty/);
});

test("the report prints counts and identifiers only, never reasons", () => {
  const rows = { rows: [row("skill", "alpha", "keep", "private-reason-text"), row("rule", "9", "cut", "another-reason")] };
  const text = format(checkCoverage(INVENTORY, rows));
  assert.match(text, /^items 4, rows 2, classified 1, missing 3, repeated 0, unmatched 1, invalid 0$/m);
  assert.doesNotMatch(text, /private-reason-text|another-reason/);
});

test("bad input exits 2", () => {
  assert.throws(() => checkCoverage({ items: [item("skill", "a"), item("skill", "a")] }, { rows: [] }), /listed twice/);
  assert.throws(() => checkCoverage({ items: [item("tool", "a")] }, { rows: [] }), /kind: expected skill, section, rule/);
  assert.throws(() => checkCoverage(INVENTORY, {}), /expected \{ "rows": \[\] \}/);
  const bad = run(INVENTORY, "{ not json");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid JSON/);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(JSON.parse(run(INVENTORY, COMPLETE, "--json").stdout).ok, true);
});
