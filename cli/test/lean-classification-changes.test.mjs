// Tests for scripts/lean/classification-changes.mjs (#2666): what changed between two classification tables. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compareClassifications, format } from "../../scripts/lean/classification-changes.mjs";
import { checkCoverage, format as coverageFormat } from "../../scripts/lean/classification-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/classification-changes.mjs", import.meta.url));
const row = (kind, name, decision, reason = "synthetic reason") => ({ kind, name, decision, reason });
const BEFORE = { rows: [row("skill", "alpha", "keep"), row("rule", "alpha", "enforce")] };
const AFTER = { rows: [row("skill", "alpha", "cut"), row("rule", "alpha", "enforce"), row("section", "Beta", "keep")] };

function run(before, after, ...flags) {
  const dir = tmp("onrails-lean-changes-");
  put(dir, "before.json", typeof before === "string" ? before : JSON.stringify(before));
  put(dir, "after.json", typeof after === "string" ? after : JSON.stringify(after));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "before.json"), join(dir, "after.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-2666-1: a keep-to-cut skill, an unchanged same-named rule and an added section are reported exactly", () => {
  const out = run(BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(
    out.stdout,
    [
      "before 2, after 3, moved 1, unchanged 1, added 1, removed 0",
      "transition keep -> cut: 1",
      "moved: skill:alpha keep -> cut",
      "added: section:Beta (keep)",
      "",
    ].join("\n"),
  );
  const empty = run({ rows: [] }, { rows: [] });
  assert.equal(empty.stdout, "before 0, after 0, moved 0, unchanged 0, added 0, removed 0\n");
  assert.notEqual(out.stdout, empty.stdout);
  const r = compareClassifications(BEFORE, AFTER);
  assert.deepEqual(r.counts, { before: 2, after: 3, moved: 1, unchanged: 1, added: 1, removed: 0 });
  assert.deepEqual(r.transitions, { "keep->cut": 1 });
  assert.deepEqual(r.moved, [{ item: "skill:alpha", from: "keep", to: "cut" }]);
  assert.deepEqual(r.added, [{ item: "section:Beta", decision: "keep" }]);
  assert.deepEqual(r.removed, []);
});

test("removed items and several transitions are counted per pair, sorted by item", () => {
  const before = { rows: [row("rule", "2", "cut"), row("rule", "1", "keep"), row("skill", "x", "enforce"), row("section", "Old", "keep")] };
  const after = { rows: [row("rule", "1", "enforce"), row("rule", "2", "keep"), row("skill", "x", "keep")] };
  const r = compareClassifications(before, after);
  assert.deepEqual(r.counts, { before: 4, after: 3, moved: 3, unchanged: 0, added: 0, removed: 1 });
  assert.deepEqual(r.transitions, { "cut->keep": 1, "enforce->keep": 1, "keep->enforce": 1 });
  assert.deepEqual(r.moved.map((m) => m.item), ["rule:1", "rule:2", "skill:x"]);
  assert.match(format(r), /^removed: section:Old \(was keep\)$/m);
});

test("the report prints counts and identifiers only, never reasons", () => {
  const text = format(compareClassifications({ rows: [row("skill", "alpha", "keep", "private-before")] }, { rows: [row("skill", "alpha", "cut", "private-after")] }));
  assert.doesNotMatch(text, /private-before|private-after/);
  assert.doesNotMatch(run(BEFORE, AFTER, "--json").stdout, /synthetic reason/);
});

test("a missing or invalid decision is never inferred and exits 2", () => {
  const bad = run(BEFORE, { rows: [{ kind: "skill", name: "alpha", reason: "r" }] });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /after: row 0 skill:alpha: decision must be exactly one of keep, enforce, cut/);
  assert.equal(bad.stdout, "");
  assert.throws(() => compareClassifications(BEFORE, { rows: [row("skill", "alpha", "keep,cut")] }), /decision must be exactly one/);
});

test("an item classified twice, a bad kind or bad JSON exits 2", () => {
  assert.throws(() => compareClassifications({ rows: [row("rule", "1", "keep"), row("rule", "1", "cut")] }, { rows: [] }), /before: rule:1 is classified more than once \(rows 0, 1\)/);
  assert.throws(() => compareClassifications({ rows: [row("tool", "a", "keep")] }, { rows: [] }), /kind: expected skill, section, rule/);
  assert.throws(() => compareClassifications({}, { rows: [] }), /before: expected \{ "rows": \[\] \}/);
  assert.equal(run(BEFORE, "{ not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.deepEqual(JSON.parse(run(BEFORE, AFTER, "--json").stdout).counts.moved, 1);
});

test("the coverage report is unchanged by the shared helpers", () => {
  const text = coverageFormat(checkCoverage({ items: [{ kind: "skill", name: "alpha" }] }, { rows: [row("skill", "alpha", "keep")] }));
  assert.equal(text, "items 1, rows 1, classified 1, missing 0, repeated 0, unmatched 0, invalid 0\nok: every item is classified exactly once\n");
});
