// Tests for scripts/lean/evidence-coverage.mjs (#2544): enforce rows lacking a measured comparison. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkEvidence } from "../../scripts/lean/evidence-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/evidence-coverage.mjs", import.meta.url));
const row = (name, decision) => ({ kind: "rule", name, decision, reason: "synthetic reason" });
const ROWS = { rows: [row("4", "enforce"), row("6", "enforce"), row("8", "keep")] };
const EXAMPLE = {
  evidence: [
    { kind: "rule", name: "4", check: "issue-read-via-trust", before: { held: 2, broke: 1, unknown: 1 }, after: { held: 3, broke: 0, unknown: 0 } },
    { kind: "rule", name: "6", check: "background-via-registry", before: { held: 1 }, after: { unknown: 4 } },
  ],
};

function run(classification, evidence, ...flags) {
  const dir = tmp("onrails-lean-evidence-");
  put(dir, "rows.json", JSON.stringify(classification));
  put(dir, "evidence.json", typeof evidence === "string" ? evidence : JSON.stringify(evidence));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "rows.json"), join(dir, "evidence.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-2544-1: the real report on the example lists only rule 6 as a gap", () => {
  const out = run(ROWS, EXAMPLE, "--json");
  assert.equal(out.status, 1, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.gaps, [{ item: "rule:6", reason: "no observed outcome after" }]);
  assert.deepEqual(r.compared, [{ item: "rule:4", check: "issue-read-via-trust" }]);
  assert.deepEqual(r.counts, { enforce: 2, withEvidence: 2, checksNamed: 2, checksMeasured: 2, compared: 1, gaps: 1, unmatchedEvidence: 0 });
  assert.deepEqual(r.observed, { before: { held: 3, broke: 1, unknown: 1 }, after: { held: 3, broke: 0, unknown: 4 } });
  const text = run(ROWS, EXAMPLE);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^gap: rule:6: no observed outcome after$/m);
  assert.doesNotMatch(text.stdout, /rule:8/);
});

test("every enforce row compared passes and exits zero", () => {
  const evidence = { evidence: [EXAMPLE.evidence[0], { ...EXAMPLE.evidence[1], after: { broke: 1, unknown: 4 } }] };
  const r = checkEvidence(ROWS, evidence);
  assert.equal(r.ok, true);
  assert.equal(run(ROWS, evidence).status, 0);
});

test("missing evidence, a missing check and an unmeasured check are each a gap", () => {
  const rows = { rows: [row("1", "enforce"), row("2", "enforce"), row("3", "enforce")] };
  const both = { held: 1, broke: 1 };
  const evidence = { evidence: [{ kind: "rule", name: "2", before: both, after: both }, { kind: "rule", name: "3", check: "made-up-check", before: both, after: both }] };
  const r = checkEvidence(rows, evidence);
  assert.deepEqual(r.gaps, [
    { item: "rule:1", reason: "no evidence" },
    { item: "rule:2", reason: "no check named" },
    { item: "rule:3", reason: "check not measured by usage.mjs" },
  ]);
  assert.equal(r.counts.withEvidence, 2);
  assert.equal(r.counts.checksMeasured, 0);
});

test("evidence that matches no enforce row is counted, never named, and unknown checks stay out of the output", () => {
  const evidence = { evidence: [...EXAMPLE.evidence, { kind: "rule", name: "private-project-x", check: "rm -rf /", before: { held: 1 }, after: { held: 1 } }, { kind: "rule", name: "8", check: "secret-check-name" }] };
  const out = run(ROWS, evidence);
  assert.match(out.stdout, /unmatched evidence 2/);
  assert.doesNotMatch(out.stdout, /private-project-x|rm -rf|secret-check-name|rule:8/);
});

test("a skill and a rule with the same name stay distinct", () => {
  const rows = { rows: [{ kind: "skill", name: "4", decision: "enforce", reason: "r" }] };
  const r = checkEvidence(rows, EXAMPLE);
  assert.deepEqual(r.gaps, [{ item: "skill:4", reason: "no evidence" }]);
  assert.equal(r.counts.unmatchedEvidence, 2);
});

test("bad input exits 2 with a field path, never a value", () => {
  const repeated = run(ROWS, { evidence: [EXAMPLE.evidence[0], EXAMPLE.evidence[0]] });
  assert.equal(repeated.status, 2);
  assert.match(repeated.stderr, /evidence\.evidence\[1\]: repeats evidence\.evidence\[0\]/);
  const negative = run(ROWS, { evidence: [{ kind: "rule", name: "4", before: { held: -1 } }] });
  assert.equal(negative.status, 2);
  assert.match(negative.stderr, /evidence\.evidence\[0\]\.before\.held: expected a count/);
  assert.equal(run(ROWS, "{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "only-one.json"], { encoding: "utf8", env: safeEnv() }).status, 2);
});
