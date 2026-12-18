// Tests for scripts/lean/usage-classification.mjs (#2671): observed skill use beside each decision. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { emptyCounts, renderSection, withSection } from "../../scripts/lean/usage.mjs";
import { joinUsage, parseUsage } from "../../scripts/lean/usage-classification.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/usage-classification.mjs", import.meta.url));
const row = (name, decision, kind = "skill") => ({ kind, name, decision, reason: "synthetic reason, never printed" });
// alpha is kept and loaded twice; beta is cut and counted at zero; gamma is cut and absent from the count table.
// delta is used but unclassified, so a report that averaged or summed the whole table would show other numbers.
const CLASSIFICATION = { rows: [row("alpha", "keep"), row("beta", "cut"), row("gamma", "cut"), row("Intro", "keep", "section")] };

/** A saved report in the exact form usage.mjs writes, around other document text. */
function savedReport() {
  const counts = emptyCounts(["alpha", "beta", "delta"]);
  counts.skills.alpha.loads = 2;
  counts.skills.delta.invocations = 4;
  counts.skills["(other)"].loads = 7;
  return withSection("# Lean core\n\nIntro text.\n", renderSection(counts, "2026-12-18"));
}

function run(classification, report, ...flags) {
  const dir = tmp("onrails-lean-usage-class-");
  put(dir, "rows.json", typeof classification === "string" ? classification : JSON.stringify(classification));
  put(dir, "lean-core.md", report);
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "rows.json"), join(dir, "lean-core.md")], { encoding: "utf8", env: safeEnv() });
}

test("AC-2671-1: kept, zero and absent skills all appear, and only the absent one shows missing evidence", () => {
  const out = run(CLASSIFICATION, savedReport());
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "skill alpha: keep, evidence observed, invocations 0, loads 2",
    "skill beta: cut, evidence zero, invocations 0, loads 0",
    "skill gamma: cut, evidence missing",
    "group keep: skills 1, observed 1, zero 0, missing 0, invocations 0, loads 2",
    "group enforce: skills 0, observed 0, zero 0, missing 0, invocations 0, loads 0",
    "group cut: skills 2, observed 0, zero 1, missing 1, invocations 0, loads 0",
    "total: skills 3, observed 1, zero 1, missing 1, invocations 0, loads 2",
    "",
  ].join("\n"));
  assert.equal(out.stdout.match(/missing$/gm).length, 1);
  for (const text of ["synthetic reason", "delta", "(other)", "Intro", "lean-core"]) assert.ok(!out.stdout.includes(text), `"${text}" leaked`);
});

test("the joined counts differ from an empty report and from a table-wide average", () => {
  const empty = withSection("", renderSection(emptyCounts([]), "2026-12-18"));
  const r = joinUsage(CLASSIFICATION, parseUsage(empty));
  assert.deepEqual(r.total, { skills: 3, observed: 0, zero: 0, missing: 3, invocations: 0, loads: 0 });
  const joined = joinUsage(CLASSIFICATION, parseUsage(savedReport()));
  assert.notDeepEqual(joined.total, r.total);
  assert.equal(joined.rows.find((x) => x.skill === "beta").loads, 0);
});

test("--json gives the same rows with null counts for the absent skill, and decisions pass through unchanged", () => {
  const out = run(CLASSIFICATION, savedReport(), "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.rows, [
    { skill: "alpha", decision: "keep", evidence: "observed", invocations: 0, loads: 2 },
    { skill: "beta", decision: "cut", evidence: "zero", invocations: 0, loads: 0 },
    { skill: "gamma", decision: "cut", evidence: "missing", invocations: null, loads: null },
  ]);
});

test("bad input exits 2 with the reason", () => {
  assert.equal(run("{not json", savedReport()).status, 2);
  const noSection = run(CLASSIFICATION, "# Lean core\n");
  assert.equal(noSection.status, 2);
  assert.match(noSection.stderr, /no usage section/);
  const twice = run({ rows: [row("alpha", "keep"), row("alpha", "cut")] }, savedReport());
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /classified twice/);
  assert.equal(run({ rows: [row("alpha", "maybe")] }, savedReport()).status, 2);
  const usage = spawnSync(process.execPath, [SCRIPT, "only-one.json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(usage.status, 2);
});
