// Tests for scripts/lean/decision-sections.mjs (#3009 slice 4): each host's instruction bytes grouped by section
// decision, with the preamble and wrapper apart and rule rows never added twice. Synthetic checkouts only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { measureTarget } from "../../scripts/lean/context-size.mjs";
import { decisionSections, format } from "../../scripts/lean/decision-sections.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/decision-sections.mjs", import.meta.url));
const bytes = (text) => Buffer.byteLength(text, "utf8");

// The file is the four chunks end to end, so each chunk's bytes are the expected section bytes.
const PREAMBLE = "# AGENTS.md\n\nRead this first — it's short.\n\n";
const RULES = "## Standing rules\n\n1. **Ask.** Unclear? Ask.\n2. **Library first:** look it up.\n3. **Clean up.** Stop your jobs.\n\n";
const CODE = "## Code\n\n```md\n## Not a heading inside a fence\n```\n\n";
const EXTRA = "## Extra notes\n\nNobody classified this section.\n";
const AGENTS = PREAMBLE + RULES + CODE + EXTRA;

function checkout({ claude = "@AGENTS.md\n", agents = AGENTS } = {}) {
  const root = tmp("onrails-lean-sections-");
  if (agents !== null) put(root, "AGENTS.md", agents);
  if (claude !== null) put(root, "CLAUDE.md", claude);
  return root;
}
const ROWS = { rows: [
  { kind: "section", name: "Standing rules", decision: "keep", reason: "r" },
  { kind: "section", name: "Code", decision: "cut", reason: "r" },
  { kind: "rule", name: "1", decision: "enforce", reason: "r" },
  { kind: "rule", name: "2", decision: "keep", reason: "r" },
  { kind: "rule", name: "3", decision: "cut", reason: "r" },
  { kind: "skill", name: "Code", decision: "enforce", reason: "a skill row never classifies a section" },
] };

const summary = (host) => Object.fromEntries(Object.entries(host.groups).map(([g, v]) => [g, [v.sections, v.bytes]]));

function run(root, classification, ...flags) {
  const dir = tmp("onrails-lean-sections-rows-");
  if (classification !== undefined) put(dir, "rows.json", typeof classification === "string" ? classification : JSON.stringify(classification));
  return spawnSync(process.execPath, [SCRIPT, ...flags, "--root", root, join(dir, "rows.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-12190804-1: sections group by decision, rules aren't added again, and the sum is the instruction cost", () => {
  const root = checkout();
  const r = decisionSections(root, ROWS);
  assert.equal(r.ok, true, r.missing.join("\n"));
  assert.equal(r.rulesNotAdded, 3);
  const [claude, codex] = r.hosts;
  const expected = {
    keep: [["Standing rules"], bytes(RULES)],
    enforce: [[], 0],
    cut: [["Code"], bytes(CODE)],
    unclassified: [["Extra notes"], bytes(EXTRA)],
    preamble: [[], bytes(PREAMBLE)],
  };
  // CLAUDE.md is "@AGENTS.md" and its LF: the import expands in place, leaving one wrapper byte.
  assert.deepEqual(summary(claude), { ...expected, wrapper: [[], 1] });
  assert.deepEqual(summary(codex), { ...expected, wrapper: [[], 0] });
  // Reconciled to the original instruction cost: context-size.mjs's instructions part on each host.
  assert.equal(codex.bytes, bytes(AGENTS));
  assert.equal(claude.bytes, bytes(AGENTS) + 1);
  for (const host of r.hosts) {
    assert.equal(host.reconciled, true);
    assert.equal(host.bytes, measureTarget(root, host.target).parts.find((p) => p.part === "instructions").bytes);
  }

  const out = run(root, ROWS);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Rule rows not added again: 3 \(their bytes are inside their section\)$/m);
  assert.match(out.stdout, new RegExp(`^ +${bytes(EXTRA)} +~${Math.ceil(bytes(EXTRA) / 4)}  unclassified \\(1\\): Extra notes$`, "m"));
  assert.match(out.stdout, /^ok: every host grouped and reconciled$/m);
  assert.doesNotMatch(out.stdout, /Nobody classified|Stop your jobs/);
});

test("AC-12190804-2: an absent classification or instruction file is named as missing evidence", () => {
  const none = decisionSections(checkout(), undefined);
  assert.equal(none.ok, false);
  assert.deepEqual(none.missing, ["classification: no classification rows were supplied"]);
  assert.deepEqual(none.hosts, []);

  const noClaude = decisionSections(checkout({ claude: null }), ROWS);
  assert.equal(noClaude.ok, false);
  assert.deepEqual(noClaude.missing, ["host claude-code: no instruction file at CLAUDE.md"]);
  assert.deepEqual(noClaude.hosts.map((h) => h.target), ["codex"]);
  assert.match(format(noClaude), /^missing evidence: host claude-code: no instruction file at CLAUDE\.md$/m);

  const out = run(checkout(), undefined);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^missing evidence: classification: no classification rows were supplied$/m);
  assert.match(out.stdout, /^not ok: evidence is missing, so the grouping is incomplete$/m);
});

test("bad input exits 2", () => {
  const root = checkout();
  assert.throws(() => decisionSections(root, { rows: [{ kind: "section", name: "Code", decision: "drop", reason: "r" }] }), /expected keep, enforce, cut/);
  assert.throws(() => decisionSections(root, {}), /expected \{ "rows": \[\] \}/);
  assert.equal(run(root, ROWS, "--bogus").status, 2);
  const bad = run(root, "{ not json");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input is not valid JSON/);
});
