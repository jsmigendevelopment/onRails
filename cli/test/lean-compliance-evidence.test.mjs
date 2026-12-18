// Tests for scripts/lean/compliance-evidence.mjs (#2663): two saved usage.mjs reports and an item-to-check mapping
// become evidence that evidence-coverage.mjs counts. Synthetic reports only, rendered by usage.mjs itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { buildEvidence } from "../../scripts/lean/compliance-evidence.mjs";
import { emptyCounts, renderSection } from "../../scripts/lean/usage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/compliance-evidence.mjs", import.meta.url));
const COVERAGE = fileURLToPath(new URL("../../scripts/lean/evidence-coverage.mjs", import.meta.url));

/** A saved usage report with the given rule counts; every other rule stays at zero. */
function report(rules) {
  const counts = emptyCounts(["build"]);
  Object.assign(counts.rules, rules);
  return renderSection(counts, "2026-12-18");
}

const ROWS = {
  rows: [
    { kind: "rule", name: "4", decision: "enforce", reason: "r" },
    { kind: "rule", name: "6", decision: "enforce", reason: "r" },
    { kind: "rule", name: "9", decision: "enforce", reason: "r" },
    { kind: "rule", name: "2", decision: "keep", reason: "r" },
  ],
};
const MAPPING = {
  mapping: [
    { kind: "rule", name: "4", check: "issue-read-via-trust" },
    { kind: "rule", name: "6", check: "background-via-registry" },
  ],
};
// rule:4 is observed both days; rule:6 has an observation on day one and unknowns only on day two; rule:9 is unmapped.
const BEFORE = report({ "issue-read-via-trust": { held: 2, broke: 1, unknown: 0 }, "background-via-registry": { held: 1, broke: 0, unknown: 0 } });
const AFTER = report({ "issue-read-via-trust": { held: 3, broke: 0, unknown: 1 }, "background-via-registry": { held: 0, broke: 0, unknown: 4 } });

/** Runs the evidence command, then the existing coverage command on its output. */
function pipeline(before, after, mapping = MAPPING) {
  const dir = tmp("onrails-lean-compliance-evidence-");
  put(dir, "before.md", before);
  put(dir, "after.md", after);
  put(dir, "mapping.json", JSON.stringify(mapping));
  put(dir, "rows.json", JSON.stringify(ROWS));
  const opts = { encoding: "utf8", env: safeEnv() };
  const evidence = spawnSync(process.execPath, [SCRIPT, join(dir, "before.md"), join(dir, "after.md"), join(dir, "mapping.json")], opts);
  if (evidence.status !== 0) return { evidence };
  put(dir, "evidence.json", evidence.stdout);
  const coverage = spawnSync(process.execPath, [COVERAGE, join(dir, "rows.json"), join(dir, "evidence.json")], opts);
  return { evidence, coverage };
}

test("AC-2663-1: one measured item, the unknown-only and unmapped rows are both gaps", () => {
  const { evidence, coverage } = pipeline(BEFORE, AFTER);
  assert.equal(evidence.status, 0, evidence.stderr);
  assert.equal(coverage.status, 1, coverage.stderr);
  assert.equal(
    coverage.stdout,
    [
      "enforce rows 3, with evidence 2, checks named 2, checks measured 2, compared 1, gaps 2, unmatched evidence 0",
      "before: held 3, broke 1, unknown 0 (unknown is not observed)",
      "after: held 3, broke 0, unknown 5 (unknown is not observed)",
      "compared: rule:4 (issue-read-via-trust)",
      "gap: rule:6: no observed outcome after",
      "gap: rule:9: no evidence",
      "not ok: some enforce rows have no measured comparison",
      "",
    ].join("\n"),
  );
});

test("AC-2663-1: each group keeps its own counts, unknowns carried, not a global average", () => {
  const { evidence } = buildEvidence(BEFORE, AFTER, MAPPING);
  assert.deepEqual(evidence, [
    { kind: "rule", name: "4", check: "issue-read-via-trust", before: { held: 2, broke: 1, unknown: 0 }, after: { held: 3, broke: 0, unknown: 1 } },
    { kind: "rule", name: "6", check: "background-via-registry", before: { held: 1, broke: 0, unknown: 0 }, after: { held: 0, broke: 0, unknown: 4 } },
  ]);
});

test("AC-2663-1: empty reports give no measured item, so the result above isn't constant", () => {
  const { evidence, coverage } = pipeline(report({}), report({}));
  assert.equal(evidence.status, 0, evidence.stderr);
  assert.equal(coverage.status, 1);
  assert.match(coverage.stdout, /^enforce rows 3, with evidence 2, checks named 2, checks measured 2, compared 0, gaps 3, unmatched evidence 0$/m);
  assert.match(coverage.stdout, /^gap: rule:4: no observed outcome before or after$/m);
  assert.doesNotMatch(coverage.stdout, /^compared:/m);
});

test("a check missing from a report counts zero there", () => {
  const partial = BEFORE.replace(/^\|\s*background-via-registry\s*\|.*\n/m, "");
  const { evidence } = buildEvidence(partial, AFTER, MAPPING);
  assert.deepEqual(evidence[1].before, { held: 0, broke: 0, unknown: 0 });
});

test("bad mappings are refused by field path, never echoing values", () => {
  const cases = [
    [{}, /mapping: expected/],
    [{ mapping: [{ kind: "rule", name: "4", check: "secret-project-check" }] }, /mapping\.mapping\[0\]\.check: expected one of/],
    [{ mapping: [{ kind: "other", name: "4", check: "issue-read-via-trust" }] }, /mapping\.mapping\[0\]\.kind/],
    [{ mapping: [MAPPING.mapping[0], MAPPING.mapping[0]] }, /mapping\.mapping\[1\]: repeats mapping\.mapping\[0\]/],
  ];
  for (const [mapping, reason] of cases) {
    const { evidence } = pipeline(BEFORE, AFTER, mapping);
    assert.equal(evidence.status, 2);
    assert.match(evidence.stderr, reason);
    assert.doesNotMatch(evidence.stderr, /secret-project-check/);
    assert.equal(evidence.stdout, "");
  }
});

test("a report with no usage section exits 2 with the window named", () => {
  const { evidence } = pipeline("no section here", AFTER);
  assert.equal(evidence.status, 2);
  assert.match(evidence.stderr, /^compliance-evidence: before: no usage section/);
});

test("wrong arguments print usage and exit 2", () => {
  const out = spawnSync(process.execPath, [SCRIPT, "a.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: compliance-evidence\.mjs/);
});
