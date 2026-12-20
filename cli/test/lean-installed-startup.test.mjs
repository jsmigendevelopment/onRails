// Tests for scripts/lean/installed-startup.mjs (#3060 slice 1): an installed project measured against a reference
// checkout, each root through context-size.mjs's measureAll(), installed totals against m1-remaining.mjs.
// Synthetic project roots only, built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { absentEvidence, compare, format } from "../../scripts/lean/installed-startup.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/installed-startup.mjs", import.meta.url));

const skill = (name) => `---\nname: ${name}\ndescription: Demo skill.\n---\n`; // listing line "- skN: Demo skill.\n" = 19 B

/**
 * A project root: AGENTS.md of `agents` bytes, CLAUDE.md importing it, one Codex skill and two Claude skills, no hook.
 * Codex total = agents + 19. Claude total = (agents + 1, the import line's newline) + 38.
 */
function project(agents, { claude = "@AGENTS.md\n", withAgents = true } = {}) {
  const root = tmp("onrails-lean-installed-");
  if (withAgents) put(root, "AGENTS.md", `${"a".repeat(agents - 1)}\n`);
  if (claude !== null) put(root, "CLAUDE.md", claude);
  put(root, ".agents/skills/sk1/SKILL.md", skill("sk1"));
  put(root, ".claude/skills/sk1/SKILL.md", skill("sk1"));
  put(root, ".claude/skills/sk2/SKILL.md", skill("sk2"));
  return root;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const totals = (result) => result.rows.map((t) => [t.target, t.status, t.reference, t.installed, t.difference]);

test("AC-1913101-1: WHEN the installed AGENTS.md is 80 B larger THEN both targets show +80 B and each installed total is checked against M1", () => {
  const reference = project(8855);
  const installed = project(8935);
  const result = compare(reference, installed);

  assert.deepEqual(totals(result), [
    ["claude-code", "measured", 8894, 8974, 80],
    ["codex", "measured", 8874, 8954, 80],
  ]);
  assert.deepEqual(result.rows.map((t) => t.parts), [
    [
      { part: "instructions", reference: 8856, installed: 8936, difference: 80 },
      { part: "skills", reference: 38, installed: 38, difference: 0 },
      { part: "hook", reference: 0, installed: 0, difference: 0 },
    ],
    [
      { part: "instructions", reference: 8855, installed: 8935, difference: 80 },
      { part: "skills", reference: 19, installed: 19, difference: 0 },
      { part: "hook", reference: 0, installed: 0, difference: 0 },
    ],
  ]);
  // The installed totals as m1-remaining.mjs reads them: Claude 16 B over the 8,958 B limit, Codex within.
  assert.deepEqual(result.rows.map((t) => t.m1), [
    { status: "fail", bytes: 8974, limit: 8958, toCut: 16, passes: false },
    { status: "pass", bytes: 8954, limit: 8958, toCut: 0, passes: true },
  ]);
  assert.deepEqual([result.targets, result.measured, result.unavailable, result.passing], [2, 2, 0, 1]);

  const out = run("--reference", reference, "--installed", installed);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ {2}reference 8894 B {2}installed 8974 B {2}difference \+80 B$/m);
  assert.match(out.stdout, /^ {2}reference 8874 B {2}installed 8954 B {2}difference \+80 B$/m);
  assert.match(out.stdout, /^ {2}installed against M1: FAIL, 16 B to cut$/m);
  assert.match(out.stdout, /^ {2}installed against M1: PASS, 0 B to cut$/m);
  assert.match(out.stdout, /^measured: 2 of 2 targets /m);
  // Counts only: neither root's path appears.
  assert.equal(out.stdout.includes(reference) || out.stdout.includes(installed), false);

  const json = run("--json", "--installed", installed, "--reference", reference);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(result)));
});

test("AC-1913101-1: WHEN a root is not given THEN usage, exit 2, and nothing falls back to this checkout", () => {
  const reference = project(100);
  for (const args of [[], ["--reference", reference], ["--installed", reference], ["--reference", reference, "--installed"], ["--bogus"]]) {
    const out = run(...args);
    assert.equal(out.status, 2, `args ${args.join(" ")}`);
    assert.match(out.stderr, /^usage: installed-startup\.mjs/);
    assert.equal(out.stdout, "");
  }
});

test("AC-1913101-2: WHEN the required evidence is absent THEN the target is unavailable and out of the measured denominator", () => {
  const reference = project(8855);

  // No AGENTS.md in the installed root: Codex lacks its file and Claude's import is missing. Neither is credited.
  const noAgents = compare(reference, project(0, { withAgents: false }));
  assert.deepEqual(noAgents.rows.map((t) => [t.target, t.status, t.reason, t.m1]), [
    ["claude-code", "unavailable", "installed: AGENTS.md missing (imported)", null],
    ["codex", "unavailable", "installed: AGENTS.md missing", null],
  ]);
  assert.deepEqual([noAgents.measured, noAgents.unavailable, noAgents.passing], [0, 2, 0]);
  assert.match(format(noAgents), /^measured: 0 of 2 targets /m);
  assert.match(format(noAgents), /^installed within the limit: 0 of 0 measured$/m);

  // One target missing: only the other is measured, and only it counts.
  const noClaude = compare(reference, project(8935, { claude: null }));
  assert.deepEqual(totals(noClaude), [
    ["claude-code", "unavailable", undefined, undefined, undefined],
    ["codex", "measured", 8874, 8954, 80],
  ]);
  assert.equal(noClaude.rows[0].reason, "installed: CLAUDE.md missing");
  assert.deepEqual([noClaude.measured, noClaude.unavailable, noClaude.passing], [1, 1, 1]);

  // A root that does not exist: every target unavailable, on the side it belongs to.
  const gone = join(tmp("onrails-lean-installed-"), "not-here");
  assert.equal(absentEvidence(gone, "codex"), "project root not found");
  const noRoot = compare(gone, project(8935));
  assert.deepEqual(noRoot.rows.map((t) => t.reason), ["reference: project root not found", "reference: project root not found"]);
  assert.equal(noRoot.measured, 0);

  const out = run("--reference", reference, "--installed", project(0, { withAgents: false }));
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^ {2}unavailable \(installed: AGENTS\.md missing\): not measured, not counted$/m);
  assert.doesNotMatch(out.stdout, /PASS/);
  assert.match(out.stdout, /^measured: 0 of 2 targets /m);
});
