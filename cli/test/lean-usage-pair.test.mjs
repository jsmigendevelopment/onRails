// Tests for scripts/lean/usage-pair.mjs (#3012 slice 1): kept-skill usage across two saved reports. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { emptyCounts, renderSection, withSection } from "../../scripts/lean/usage.mjs";
import { joinUsage, parseUsage } from "../../scripts/lean/usage-classification.mjs";
import { pairUsage } from "../../scripts/lean/usage-pair.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/usage-pair.mjs", import.meta.url));
const row = (name, decision, kind = "skill") => ({ kind, name, decision, reason: "synthetic reason, never printed" });
// alpha is invoked without a read; beta is measured at zero on both sides; gamma is absent from the after report.
// omega is cut and heavily used, so a count against the wrong group (or the whole table) would change the totals.
const CLASSIFICATION = { rows: [row("alpha", "keep"), row("beta", "keep"), row("gamma", "keep"), row("omega", "cut"), row("Intro", "keep", "section")] };

/** A saved report in the exact form usage.mjs writes, around other document text. */
function report(names, set) {
  const counts = emptyCounts(names);
  for (const [name, c] of Object.entries(set)) Object.assign(counts.skills[name], c);
  return withSection("# Lean core\n\nIntro text.\n", renderSection(counts, "2026-12-19"));
}
const BEFORE = report(["alpha", "beta", "gamma", "omega"], { alpha: { invocations: 3 }, gamma: { invocations: 1, loads: 2 }, omega: { invocations: 9, loads: 9 }, "(other)": { loads: 5 } });
const AFTER = report(["alpha", "beta", "omega"], { alpha: { invocations: 5 }, omega: { invocations: 1 }, "(other)": { loads: 1 } });

function run(files, ...flags) {
  const dir = tmp("onrails-lean-usage-pair-");
  const paths = Object.entries(files).map(([name, text]) => {
    put(dir, name, typeof text === "string" ? text : JSON.stringify(text));
    return join(dir, name);
  });
  return spawnSync(process.execPath, [SCRIPT, ...flags, ...paths], { encoding: "utf8", env: safeEnv() });
}
const all = () => ({ "rows.json": CLASSIFICATION, "before.md": BEFORE, "after.md": AFTER });

test("AC-12191101-1: invoked without a read, measured at zero and absent after each get their exact values", () => {
  const out = run(all());
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "skill alpha: before evidence observed, invocations 3, loads 0; after evidence observed, invocations 5, loads 0; change invocations +2, loads 0",
    "skill beta: before evidence zero, invocations 0, loads 0; after evidence zero, invocations 0, loads 0; change invocations 0, loads 0",
    "skill gamma: before evidence observed, invocations 1, loads 2; after evidence missing; change unmeasured",
    "before: skills 3, observed 2, zero 1, missing 0, invocations 4, loads 2",
    "after: skills 3, observed 1, zero 1, missing 1, invocations 5, loads 0",
    "compared: skills 2 of 3, invocations +2, loads 0",
    "missing evidence: gamma (after)",
    "",
  ].join("\n"));
  for (const text of ["synthetic reason", "omega", "(other)", "Intro", "lean-core"]) assert.ok(!out.stdout.includes(text), `"${text}" leaked`);
});

test("AC-12191101-1: each side matches usage-classification.mjs's own keep rows and keep group", () => {
  const r = pairUsage(CLASSIFICATION, parseUsage(BEFORE), parseUsage(AFTER));
  for (const [side, text] of [["before", BEFORE], ["after", AFTER]]) {
    const existing = joinUsage(CLASSIFICATION, parseUsage(text));
    const keep = existing.rows.filter((x) => x.decision === "keep");
    assert.deepEqual(r.rows.map((x) => x[side].evidence), keep.map((x) => x.evidence));
    assert.deepEqual(r.rows.map((x) => x[side].invocations ?? null), keep.map((x) => x.invocations));
    assert.deepEqual(r.rows.map((x) => x[side].loads ?? null), keep.map((x) => x.loads));
    assert.deepEqual(r[side], existing.groups.keep);
  }
});

test("AC-12191101-1: --json keeps a zero count distinct from a missing one", () => {
  const out = run(all(), "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.rows, [
    { skill: "alpha", before: { evidence: "observed", invocations: 3, loads: 0 }, after: { evidence: "observed", invocations: 5, loads: 0 }, change: { invocations: 2, loads: 0 } },
    { skill: "beta", before: { evidence: "zero", invocations: 0, loads: 0 }, after: { evidence: "zero", invocations: 0, loads: 0 }, change: { invocations: 0, loads: 0 } },
    { skill: "gamma", before: { evidence: "observed", invocations: 1, loads: 2 }, after: { evidence: "missing" }, change: null },
  ]);
  assert.deepEqual(r.compared, { skills: 2, of: 3, invocations: 2, loads: 0 });
  assert.deepEqual(r.missing, [{ skill: "gamma", sides: ["after"] }]);
});

test("AC-12191101-2: an absent observation or input is named, never reported as success", () => {
  const noAfter = run({ "rows.json": CLASSIFICATION, "before.md": BEFORE });
  assert.equal(noAfter.status, 2);
  assert.equal(noAfter.stdout, "");
  assert.match(noAfter.stderr, /^usage-pair: missing input: after report\n/);
  const onlyRows = run({ "rows.json": CLASSIFICATION });
  assert.match(onlyRows.stderr, /missing input: before report, after report/);
  const noSection = run({ "rows.json": CLASSIFICATION, "before.md": BEFORE, "after.md": "# Lean core\n" });
  assert.equal(noSection.status, 2);
  assert.equal(noSection.stdout, "");
  assert.match(noSection.stderr, /^usage-pair: after report: no usage section\n$/);
  const noKeep = run({ "rows.json": { rows: [row("omega", "cut")] }, "before.md": BEFORE, "after.md": AFTER });
  assert.equal(noKeep.status, 2);
  assert.match(noKeep.stderr, /no kept skill to compare/);
  const absentBoth = run({ "rows.json": { rows: [row("zeta", "keep")] }, "before.md": BEFORE, "after.md": AFTER });
  assert.equal(absentBoth.status, 0, absentBoth.stderr);
  assert.match(absentBoth.stdout, /^skill zeta: before evidence missing; after evidence missing; change unmeasured$/m);
  assert.match(absentBoth.stdout, /^compared: skills 0 of 1, invocations 0, loads 0$/m);
  assert.match(absentBoth.stdout, /^missing evidence: zeta \(before, after\)$/m);
});

test("bad input exits 2 with the reason", () => {
  assert.match(run({ "rows.json": "{not json", "before.md": BEFORE, "after.md": AFTER }).stderr, /classification: input is not valid JSON/);
  const twice = run({ "rows.json": { rows: [row("alpha", "keep"), row("alpha", "cut")] }, "before.md": BEFORE, "after.md": AFTER });
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /classified twice/);
  const gone = spawnSync(process.execPath, [SCRIPT, "/nonexistent/rows.json", "/nonexistent/b.md", "/nonexistent/a.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(gone.status, 2);
  assert.match(gone.stderr, /classification: file not found/);
  const extra = spawnSync(process.execPath, [SCRIPT, "a", "b", "c", "d"], { encoding: "utf8", env: safeEnv() });
  assert.equal(extra.status, 2);
});
