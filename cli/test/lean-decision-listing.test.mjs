// Tests for scripts/lean/decision-listing.mjs (#3009 slice 3): each host's listing bytes grouped by keep, enforce, cut
// and unclassified, reconciled to listing-cost.mjs. Synthetic checkouts and classification only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { decisionListing, format } from "../../scripts/lean/decision-listing.mjs";
import { listingCost } from "../../scripts/lean/listing-cost.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/decision-listing.mjs", import.meta.url));
const skill = (name, desc) => `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody text that the listing never counts.\n`;
const bytes = (line) => Buffer.byteLength(line, "utf8");

const SKILLS = {
  alpha: "Use when alpha runs.",
  beta: "Use when beta is cut.",
  gamma: "Use when gamma is enforced — with a dash.",
  extra: "Use when nobody classified it.",
};
// The listing lines as an agent sees them, written out so the expected bytes don't come from the code under test.
const LINE = Object.fromEntries(Object.entries(SKILLS).map(([n, d]) => [n, bytes(`- ${n}: ${d}\n`)]));

// The two hosts list different skills: Claude Code has an unclassified one, Codex lacks the cut one.
function checkout({ claude = ["alpha", "beta", "extra"], codex = ["alpha", "gamma"] } = {}) {
  const root = tmp("onrails-lean-listing-");
  for (const n of claude ?? []) put(root, `.claude/skills/${n}/SKILL.md`, skill(n, SKILLS[n]));
  for (const n of codex ?? []) put(root, `.agents/skills/${n}/SKILL.md`, skill(n, SKILLS[n]));
  return root;
}
const ROWS = { rows: [
  { kind: "skill", name: "alpha", decision: "keep", reason: "r" },
  { kind: "skill", name: "beta", decision: "cut", reason: "r" },
  { kind: "skill", name: "gamma", decision: "enforce", reason: "r" },
  { kind: "section", name: "extra", decision: "keep", reason: "a section row never classifies a skill" },
] };

function run(root, classification, ...flags) {
  const dir = tmp("onrails-lean-listing-rows-");
  if (classification !== undefined) put(dir, "rows.json", typeof classification === "string" ? classification : JSON.stringify(classification));
  return spawnSync(process.execPath, [SCRIPT, ...flags, "--root", root, join(dir, "rows.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-12190803-1: each host's groups hold exact bytes and add up to its listing-cost total", () => {
  const root = checkout();
  const r = decisionListing(root, ROWS);
  assert.equal(r.ok, true, r.missing.join("\n"));
  const [claude, codex] = r.hosts;
  assert.equal(claude.target, "claude-code");
  assert.deepEqual(Object.fromEntries(Object.entries(claude.groups).map(([g, v]) => [g, [v.skills, v.bytes]])), {
    keep: [["alpha"], LINE.alpha],
    enforce: [[], 0],
    cut: [["beta"], LINE.beta],
    unclassified: [["extra"], LINE.extra],
  });
  assert.deepEqual(Object.fromEntries(Object.entries(codex.groups).map(([g, v]) => [g, [v.skills, v.bytes]])), {
    keep: [["alpha"], LINE.alpha],
    enforce: [["gamma"], LINE.gamma],
    cut: [[], 0],
    unclassified: [[], 0],
  });
  // Reconciled to the original listing byte count on each host.
  assert.equal(claude.bytes, LINE.alpha + LINE.beta + LINE.extra);
  assert.equal(claude.bytes, listingCost(root, "claude-code").totals.bytes);
  assert.equal(codex.bytes, listingCost(root, "codex").totals.bytes);
  assert.equal(claude.reconciled && codex.reconciled, true);

  const out = run(root, ROWS);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`^ +${LINE.extra} +~${Math.ceil(LINE.extra / 4)}  unclassified \\(1\\): extra$`, "m"));
  assert.match(out.stdout, /^ok: every host grouped and reconciled$/m);
  assert.doesNotMatch(out.stdout, /never classifies|Use when/);
});

test("AC-12190803-2: an absent classification or host skills folder is named as missing evidence", () => {
  const none = decisionListing(checkout(), undefined);
  assert.equal(none.ok, false);
  assert.deepEqual(none.missing, ["classification: no classification rows were supplied"]);
  assert.deepEqual(none.hosts, []);

  const noCodex = decisionListing(checkout({ codex: null }), ROWS);
  assert.equal(noCodex.ok, false);
  assert.deepEqual(noCodex.missing, ["host codex: no skills folder at .agents/skills"]);
  assert.deepEqual(noCodex.hosts.map((h) => h.target), ["claude-code"]);
  assert.match(format(noCodex), /^missing evidence: host codex: no skills folder at \.agents\/skills$/m);

  const out = run(checkout(), undefined);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^missing evidence: classification: no classification rows were supplied$/m);
  assert.match(out.stdout, /^not ok: evidence is missing, so the grouping is incomplete$/m);
});

test("bad input exits 2", () => {
  const root = checkout();
  assert.throws(() => decisionListing(root, { rows: [{ kind: "skill", name: "alpha", decision: "drop", reason: "r" }] }), /expected keep, enforce, cut/);
  assert.throws(() => decisionListing(root, {}), /expected \{ "rows": \[\] \}/);
  assert.equal(run(root, ROWS, "--bogus").status, 2);
  const bad = run(root, "{ not json");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /input is not valid JSON/);
});
