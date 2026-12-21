// Tests for scripts/lean/examples/current-section-cost.mjs (#3811 slice 3): the original table's section rows plus
// the current supplement's, regrouped through decision-sections.mjs. Tiny local fixtures with both tables only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { measureTarget } from "../../scripts/lean/context-size.mjs";
import { currentSectionCost, supplementSections } from "../../scripts/lean/examples/current-section-cost.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/examples/current-section-cost.mjs", import.meta.url));
const bytes = (text) => Buffer.byteLength(text, "utf8");

const PREAMBLE = "# AGENTS.md\n\nRead this first.\n\n";
const RULES = "## Standing rules\n\n1. **Ask.** Unclear? Ask.\n2. **Library first:** look it up.\n\n";
const CODE = "## Code\n\n- Follow the build rules.\n\n";
const BASELINE = PREAMBLE + RULES + CODE;
// The current file adds an Evals section of exactly 254 bytes after the baseline's sections.
const EVALS_HEAD = "## Evals\n\n**Replay exports** write a private task outside the checkout. ";
const EVALS = `${EVALS_HEAD}${"x".repeat(254 - bytes(EVALS_HEAD) - 1)}\n`;
const CURRENT = BASELINE + EVALS;
// A wrapper line before the import, so a wrapper counted twice would show in the move.
const CLAUDE = "Claude Code reads this first.\n@AGENTS.md\n";

const HEAD = "| Kind | Item | Group | Reason | Carried by |\n|---|---|---|---|---|\n";
const ORIGINAL = `${HEAD}| section | Standing rules | keep | r | — |\n| section | Code | cut | r | — |\n| rule | Ask. | keep | r | — |\n| rule | Library first: | keep | r | — |\n`;
const SUPPLEMENT = `${HEAD}| section | Evals | keep | Installed replay contract needs it | #3811 |\n| rule | Ask first | keep | current label of 1 | #3811 |\n`;
const lean = (supplement = SUPPLEMENT) =>
  `# Lean core\n\n## Classification (#2481)\n\nIntro.\n\n${ORIGINAL}${supplement === null ? "" : `\nCurrent supplement.\n\n${supplement}`}\n## Compliance (#2482)\n\n${HEAD}| section | Evals | cut | another section's table is never read | — |\n`;

function root(agents = CURRENT) {
  const dir = tmp("onrails-lean-current-cost-");
  put(dir, "AGENTS.md", agents);
  put(dir, "CLAUDE.md", CLAUDE);
  return dir;
}

function run(dir, leanText, ...flags) {
  const files = tmp("onrails-lean-current-cost-in-");
  put(files, "lean-core.md", leanText);
  put(files, "baseline.md", BASELINE);
  return spawnSync(process.execPath, [SCRIPT, ...flags, "--root", dir, join(files, "lean-core.md"), join(files, "baseline.md")], { encoding: "utf8", env: safeEnv() });
}

test("AC-12210517-3: a 254-byte Evals section kept only in the supplement moves exactly 254 bytes from unclassified to keep per target", () => {
  assert.equal(bytes(EVALS), 254);
  const dir = root();
  const r = currentSectionCost(dir, lean(), BASELINE);
  assert.equal(r.ok, true, r.missing.join("\n"));
  assert.equal(r.supplementRows, 1, "only the supplement's section rows are taken");
  assert.deepEqual(r.hosts.map((h) => h.target), ["claude-code", "codex"]);
  for (const h of r.hosts) {
    assert.equal(h.moved, 254, h.target);
    assert.deepEqual(h.sections, ["Evals"]);
    assert.deepEqual(h.delta, { keep: 254, enforce: 0, cut: 0, unclassified: -254, preamble: 0, wrapper: 0 }, h.target);
    assert.equal(h.unchanged, true);
    assert.equal(h.total, h.totalBefore);
    assert.equal(h.total, measureTarget(dir, h.target).parts.find((p) => p.part === "instructions").bytes);
  }
  assert.equal(r.hosts[1].total, bytes(CURRENT));
  assert.equal(r.hosts[0].total, bytes(CURRENT) + bytes("Claude Code reads this first.\n") + 1);

  const out = run(dir, lean());
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.match(/^ {2}moved out of unclassified: 254 bytes: Evals$/gm).length, 2);
  assert.equal(out.stdout.match(/^ {2}keep: \+254 bytes$/gm).length, 2);
  assert.match(out.stdout, /^ok: every host regrouped with its total unchanged$/m);
  assert.doesNotMatch(out.stdout, /Replay exports|xxxx/);
});

test("AC-12210517-3: no supplement is missing evidence, and Evals stays unclassified", () => {
  const dir = root();
  const r = currentSectionCost(dir, lean(null), BASELINE);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['supplement: no second Kind | Item | Group | Reason table under "## Classification (#2481)"']);
  for (const h of r.hosts) assert.equal(h.moved, 0);
  const out = run(dir, lean(null));
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^not ok: evidence is missing/m);

  // A supplement without the Evals row moves nothing.
  const none = currentSectionCost(dir, lean(`${HEAD}| section | Other | keep | r | — |\n`), BASELINE);
  assert.equal(none.ok, true);
  for (const h of none.hosts) assert.deepEqual([h.moved, h.delta.keep], [0, 0]);
});

test("only tables under the classification heading are read, and bad input exits 2", () => {
  assert.deepEqual(supplementSections(lean()).rows.map((r) => [r.name, r.decision]), [["Evals", "keep"]]);
  const dir = root();
  assert.equal(run(dir, lean(), "--bogus").status, 2);
  const bad = run(dir, lean(`${HEAD}| section | Evals | drop | r | — |\n`));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /expected keep, enforce, cut/);
});
