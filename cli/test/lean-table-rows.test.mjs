// Tests for scripts/lean/table-rows.mjs (#3009 slice 1): the docs/lean-core.md classification table as the rows input
// of classification-coverage.mjs, rule names mapped to their baseline numbers. Synthetic baselines and tables only, plus
// the real table in docs/lean-core.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkCoverage } from "../../scripts/lean/classification-coverage.mjs";
import { ruleItems } from "../../scripts/lean/inventory.mjs";
import { baselineRules, format, tableRows } from "../../scripts/lean/table-rows.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/table-rows.mjs", import.meta.url));
const LEAN_CORE = readFileSync(fileURLToPath(new URL("../../docs/lean-core.md", import.meta.url)), "utf8");

// The 19 standing rules as the baseline AGENTS.md (aimain 81470129) numbered them; the table was made on that commit.
const BASELINE_NAMES = [
  "Don't assume. Ask.", "Library first:", "The code wins over the docs.", "Record decisions when made",
  "One issue, one fresh session.", "Stay inside the fence.", "Never weaken a test to make it pass.",
  "Follow the app design and architecture.", "Secrets stay secret.", "Reuse before you build.",
  "Never sit idle without telling the person.", "Never force-push or push to `main`.",
  "Below Full, ask before using the strongest model tier once per session.", "Preflight before you build.",
  "Clean up what you start.", "The person's recorded decisions outrank a skill's default gate.",
  "The live thread only talks.", "One brief, one job.", "Reload at every boundary.",
];
const agents = (numbered) => ["# AGENTS.md", "", "## Standing rules", "", ...numbered.map(([n, name]) => `${n}. **${name}** Text.`), "", "## Code", "", "- a line"].join("\n");
const BASELINE = agents(BASELINE_NAMES.map((name, i) => [i + 1, name]));

const SAMPLE = [
  "# Lean core", "",
  "## Progress", "",
  "| Kind | Item | Group | Reason |", "|---|---|---|---|", "| skill | decoy | cut | an unrelated table before |", "",
  "## Classification (#2481)", "",
  "Intro text.", "",
  "| Kind | Item | Group | Reason | Carried by |", "|---|---|---|---|---|",
  "| skill | alpha | keep | used daily | — |",
  "| section | Code | enforce | a hook holds it | #1 |",
  "| rule | First rule | keep | one line | — |",
  "| rule | Third rule | cut | moves to a skill | #2 |", "",
  "## Compliance (#2482)", "",
  "| Kind | Item | Guard | Guard test |", "|---|---|---|---|", "| skill | alpha | none yet | — |",
  "| rule | Second rule | keep | an unrelated row after |",
].join("\n");
// The middle rule was removed from AGENTS.md later; the baseline still numbers it, so Third rule stays 3, not 2.
const SAMPLE_BASELINE = agents([[1, "First rule."], [2, "Second rule."], [3, "Third rule:"]]);

function run(table, baseline, ...flags) {
  const dir = tmp("onrails-lean-rows-");
  put(dir, "lean-core.md", table);
  put(dir, "AGENTS.md", baseline);
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "lean-core.md"), join(dir, "AGENTS.md")], { encoding: "utf8", env: safeEnv() });
}

test("AC-12190801-1: the real table converts to 57 rows that cover the baseline inventory exactly once", () => {
  const r = tableRows(LEAN_CORE, BASELINE);
  assert.equal(r.ok, true, r.missing.join("\n"));
  assert.deepEqual(r.counts, { rows: 57, skill: 28, section: 10, rule: 19, keep: 32, enforce: 10, cut: 15 });
  const rules = r.rows.filter((row) => row.kind === "rule");
  assert.deepEqual(rules.map((row) => row.name), BASELINE_NAMES.map((_, i) => String(i + 1)));
  assert.deepEqual(rules[9], { kind: "rule", name: "10", decision: "cut", reason: "Repeats \"Library first\"; the order lives in `dependencies`" });
  assert.deepEqual(rules.filter((row) => row.decision === "enforce").map((row) => row.name), ["4", "6", "7", "15"]);
  assert.deepEqual(r.rows[0], { kind: "skill", name: "afk", decision: "keep", reason: "Used weekly; keeps the loop going while the owner is away" });
  // The existing measurement: classification-coverage.mjs against the baseline's skills, sections and numbered rules.
  const items = [...r.rows.filter((row) => row.kind !== "rule").map(({ kind, name }) => ({ kind, name })), ...ruleItems(BASELINE)];
  assert.deepEqual(checkCoverage({ items }, r).counts, { items: 57, rows: 57, classified: 57, missing: 0, repeated: 0, unmatched: 0, invalid: 0 });
});

test("AC-12190801-1: a removed middle rule keeps the baseline numbers, and unrelated tables are ignored", () => {
  assert.deepEqual([...baselineRules(SAMPLE_BASELINE)], [["First rule", "1"], ["Second rule", "2"], ["Third rule", "3"]]);
  const r = tableRows(SAMPLE, SAMPLE_BASELINE);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, [
    { kind: "skill", name: "alpha", decision: "keep", reason: "used daily" },
    { kind: "section", name: "Code", decision: "enforce", reason: "a hook holds it" },
    { kind: "rule", name: "1", decision: "keep", reason: "one line" },
    { kind: "rule", name: "3", decision: "cut", reason: "moves to a skill" },
  ]);
  assert.deepEqual(r.counts, { rows: 4, skill: 1, section: 1, rule: 2, keep: 2, enforce: 1, cut: 1 });
  const out = run(SAMPLE, SAMPLE_BASELINE);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "rows 4: skill 1, section 1, rule 2; keep 2, enforce 1, cut 1\nrules: 1, 3\nok: every table row converted\n");
  assert.doesNotMatch(out.stdout, /used daily|moves to a skill/);
});

test("AC-12190801-1: --out writes the rows file that classification-coverage.mjs reads", () => {
  const dir = tmp("onrails-lean-rows-out-");
  put(dir, "lean-core.md", SAMPLE);
  put(dir, "AGENTS.md", SAMPLE_BASELINE);
  const out = spawnSync(process.execPath, [SCRIPT, "--out", join(dir, "rows.json"), join(dir, "lean-core.md"), join(dir, "AGENTS.md")], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  const written = JSON.parse(readFileSync(join(dir, "rows.json"), "utf8"));
  assert.deepEqual(Object.keys(written), ["rows"]);
  assert.equal(written.rows.length, 4);
});

test("AC-12190801-2: a missing baseline, rule number or table is named as missing evidence, never guessed", () => {
  const noBaseline = tableRows(SAMPLE, "# AGENTS.md\n\n## Code\n");
  assert.equal(noBaseline.ok, false);
  assert.deepEqual(noBaseline.missing, ['baseline: no numbered rules under "## Standing rules" in the baseline file']);
  assert.equal(noBaseline.counts.rule, 0);

  const unnamed = tableRows(SAMPLE, agents([[1, "First rule"]]));
  assert.deepEqual(unnamed.missing, ['baseline: rule "Third rule" (table row 4) has no number in the baseline']);
  assert.deepEqual(unnamed.rows.filter((row) => row.kind === "rule").map((row) => row.name), ["1"]);

  assert.deepEqual(tableRows("# Lean core\n\n## Progress\n", SAMPLE_BASELINE).missing, ['table: no "## Classification (#2481)" section in the lean-core file']);
  assert.deepEqual(tableRows("## Classification (#2481)\n\nNo table yet.\n", SAMPLE_BASELINE).missing, ['table: no Kind | Item | Group | Reason table under "## Classification (#2481)"']);

  const out = run(SAMPLE, "# AGENTS.md\n");
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^missing evidence: baseline: no numbered rules/m);
  assert.match(out.stdout, /^not ok: evidence is missing, so the rows are incomplete$/m);
  assert.match(format(unnamed), /^missing evidence: baseline: rule "Third rule"/m);
});

test("bad arguments and unreadable files exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT, "only-one.md"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, "/nonexistent/a.md", "/nonexistent/b.md"], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /input file not found/);
});
