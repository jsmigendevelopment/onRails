// Tests for scripts/lean/inventory.mjs (#2571): the inventory classification-coverage.mjs checks, read from a checkout.
// Synthetic checkouts only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkCoverage } from "../../scripts/lean/classification-coverage.mjs";
import { inventory } from "../../scripts/lean/inventory.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/inventory.mjs", import.meta.url));
const pairs = (inv) => inv.items.map((i) => `${i.kind}:${i.name}`);

const AGENTS = [
  "# AGENTS.md",
  "",
  "Intro text.",
  "",
  "## Alpha section",
  "",
  "- a bullet, not a rule",
  "",
  "## Standing rules",
  "",
  "1. **First rule.** Text.",
  "2. **Second rule.** Text.",
  "   3. an indented line is not a rule",
  "",
  "```",
  "## Not a heading inside a fence",
  "4. not a rule inside a fence",
  "```",
  "",
  "## Code",
  "",
  "1. a numbered item outside the standing rules",
].join("\n");

/** A checkout with two skills in both mirrors, a helper folder with no SKILL.md, and AGENTS.md. */
function checkout({ agents = AGENTS, extra = [] } = {}) {
  const root = tmp("onrails-lean-inv-");
  for (const mirror of [".agents/skills", ".claude/skills"]) {
    for (const name of ["ask", "build"]) put(root, `${mirror}/${name}/SKILL.md`, `---\nname: ${name}\n---\n`);
  }
  put(root, ".agents/skills/figures/scripts/check.mjs", "// not a skill\n");
  for (const [path, text] of extra) put(root, path, text);
  put(root, "AGENTS.md", agents);
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-2571-1: two mirrored skills, three sections and two standing rules give exactly seven distinct pairs", () => {
  const root = checkout();
  const inv = inventory(root);
  assert.deepEqual(pairs(inv), [
    "skill:ask", "skill:build",
    "section:Alpha section", "section:Standing rules", "section:Code",
    "rule:1", "rule:2",
  ]);
  assert.equal(new Set(pairs(inv)).size, 7);
  assert.deepEqual(inv.counts, { skill: 2, section: 3, rule: 2, total: 7 });
  // Usable by the coverage checker: each pair classified once covers the inventory exactly.
  const rows = inv.items.map((i) => ({ ...i, decision: "keep", reason: "synthetic reason" }));
  const coverage = checkCoverage(inv, { rows });
  assert.equal(coverage.ok, true);
  assert.equal(coverage.counts.items, 7);
  // The CLI prints the same inventory.
  const out = run("--root", root);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), inv);
});

test("AC-2571-1: varying one input changes the result, so it is not a constant", () => {
  const moreRules = AGENTS.replace("2. **Second rule.** Text.", "2. **Second rule.** Text.\n3. **Third rule.** Text.");
  assert.deepEqual(inventory(checkout({ agents: moreRules })).counts, { skill: 2, section: 3, rule: 3, total: 8 });
  // A skill only in the Claude mirror still counts, once.
  const claudeOnly = inventory(checkout({ extra: [[".claude/skills/qa/SKILL.md", "---\nname: qa\n---\n"]] }));
  assert.deepEqual(claudeOnly.counts, { skill: 3, section: 3, rule: 2, total: 8 });
  assert.deepEqual(pairs(claudeOnly).filter((p) => p.startsWith("skill:")), ["skill:ask", "skill:build", "skill:qa"]);
});

test("the CLI writes to --out and exits 2 on bad input", () => {
  const root = checkout();
  const file = join(tmp("onrails-lean-inv-out-"), "inv.json");
  const out = run("--root", root, "--out", file);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "");
  const empty = tmp("onrails-lean-inv-empty-");
  const missing = run("--root", empty);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /no AGENTS\.md/);
  assert.equal(run("--bogus").status, 2);
});
