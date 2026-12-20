// Tests for scripts/lean/installed-instructions.mjs (#3060 slice 4): local instruction additions outside the shared kit,
// an installed project against its reference. Synthetic project roots only, built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format, split } from "../../scripts/lean/installed-instructions.mjs";
import { measureTarget } from "../../scripts/lean/context-size.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/installed-instructions.mjs", import.meta.url));

const AGENTS = "# AGENTS.md\n\n- Ask before you guess.\n- Never push to main.\n";
const IMPORT = "@AGENTS.md\n";
const CLAUDE_ONLY = "Claude only: keep each reply short and plain\n";

/** A synthetic project root holding the given files ({ path: text }). */
function project(files) {
  const dir = tmp("onrails-lean-instructions-");
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  return dir;
}
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1913104-1: WHEN the project keeps AGENTS.md and adds 45 B of Claude-only text beside the import THEN 45 B host-only, 0 shared", () => {
  assert.equal(Buffer.byteLength(CLAUDE_ONLY, "utf8"), 45);
  const shared = Buffer.byteLength(AGENTS, "utf8");
  const reference = project({ "AGENTS.md": AGENTS, "CLAUDE.md": IMPORT });
  const installed = project({ "AGENTS.md": AGENTS, "CLAUDE.md": IMPORT + CLAUDE_ONLY });

  const result = compare(reference, installed);
  assert.deepEqual([result.targets, result.measured, result.unavailable], [2, 2, 0]);
  assert.equal(result.sharedChange, 0);
  assert.deepEqual(result.hostOnlyChange, { "claude-code": 45, codex: 0 });

  const [claude, codex] = result.rows;
  assert.equal(claude.target, "claude-code");
  // The import line expands to AGENTS.md; the trailing newline after it is CLAUDE.md's own 1 B.
  assert.deepEqual(claude.reference, { available: true, total: shared + 1, shared, hostOnly: 1 });
  assert.deepEqual(claude.installed, { available: true, total: shared + 46, shared, hostOnly: 46 });
  assert.deepEqual(claude.change, { total: 45, shared: 0, hostOnly: 45 });
  // The Codex total is preserved: same AGENTS.md, no change.
  assert.deepEqual(codex.reference, { available: true, total: shared, shared, hostOnly: 0 });
  assert.deepEqual(codex.installed, codex.reference);
  assert.deepEqual(codex.change, { total: 0, shared: 0, hostOnly: 0 });
  // The shared import counted once: AGENTS.md + each host's own text, not both hosts' totals added.
  assert.deepEqual(result.combined, { reference: shared + 1, installed: shared + 46, change: 45 });

  // Beside the source measurement: the totals match context-size.mjs's instructions part on each target.
  for (const [root, side] of [[reference, "reference"], [installed, "installed"]]) {
    for (const row of result.rows) assert.equal(row[side].total, measureTarget(root, row.target).parts[0].bytes);
  }

  const out = run(reference, installed);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`^claude-code: reference ${shared + 1} B \\(shared ${shared}, host-only 1\\), installed ${shared + 46} B \\(shared ${shared}, host-only 46\\), change \\+45 B \\(shared 0, host-only \\+45\\)$`, "m"));
  assert.match(out.stdout, new RegExp(`^codex: reference ${shared} B \\(shared ${shared}, host-only 0\\), installed ${shared} B \\(shared ${shared}, host-only 0\\), change 0 B \\(shared 0, host-only 0\\)$`, "m"));
  assert.match(out.stdout, /^shared change: 0 B$/m);
  assert.match(out.stdout, new RegExp(`^combined: reference ${shared + 1} B, installed ${shared + 46} B, change \\+45 B$`, "m"));
  assert.match(out.stdout, /^measured: 2 of 2 targets /m);
  // Counts only: no instruction text and no root path in the report.
  assert.equal(out.stdout.includes("Claude only"), false);
  assert.equal(out.stdout.includes(installed), false);

  const json = run("--json", reference, installed);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(result)));
});

test("AC-1913104-1: WHEN AGENTS.md itself changes THEN the change is shared on both hosts and host-only stays 0", () => {
  const reference = project({ "AGENTS.md": AGENTS, "CLAUDE.md": IMPORT });
  const installed = project({ "AGENTS.md": `${AGENTS}- Added.\n`, "CLAUDE.md": IMPORT });
  const result = compare(reference, installed);
  assert.equal(result.sharedChange, 9);
  assert.deepEqual(result.hostOnlyChange, { "claude-code": 0, codex: 0 });
  assert.deepEqual(result.rows.map((r) => r.change), [{ total: 9, shared: 9, hostOnly: 0 }, { total: 9, shared: 9, hostOnly: 0 }]);
  assert.equal(result.combined.change, 9);
});

test("AC-1913104-2: WHEN the required evidence is absent THEN the target is unavailable and out of the measured denominator", () => {
  const reference = project({ "AGENTS.md": AGENTS, "CLAUDE.md": IMPORT });

  // Installed project without CLAUDE.md: Claude unavailable, Codex still measured, no combined or shared verdict.
  const noClaude = compare(reference, project({ "AGENTS.md": AGENTS }));
  assert.deepEqual([noClaude.measured, noClaude.unavailable], [1, 1]);
  assert.deepEqual(noClaude.rows[0], { target: "claude-code", status: "unavailable", reason: "installed: CLAUDE.md missing", reference: null, installed: null, change: null });
  assert.deepEqual(noClaude.hostOnlyChange, { codex: 0 });
  assert.equal(noClaude.sharedChange, null);
  assert.equal(noClaude.combined, null);

  // CLAUDE.md imports an AGENTS.md that isn't there: neither target can be measured, never reported as unchanged.
  const noShared = compare(reference, project({ "CLAUDE.md": IMPORT + CLAUDE_ONLY }));
  assert.deepEqual([noShared.measured, noShared.unavailable], [0, 2]);
  assert.deepEqual(noShared.rows.map((r) => r.reason), ["installed: AGENTS.md import missing", "installed: AGENTS.md missing"]);
  assert.deepEqual(split(join(reference, "nope"), "codex"), { available: false, reason: "project root not found" });
  assert.match(format(noShared), /^shared change: unavailable$/m);
  assert.match(format(noShared), /^combined: unavailable$/m);

  const out = run(reference, join(reference, "absent"));
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^claude-code: unavailable \(installed: project root not found\)$/m);
  assert.match(out.stdout, /^codex: unavailable \(installed: project root not found\)$/m);
  assert.match(out.stdout, /^measured: 0 of 2 targets /m);
});

test("bad arguments exit 2 with usage", () => {
  for (const args of [[], ["one"], ["a", "b", "c"], ["--bogus", "a", "b"]]) {
    const out = run(...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /^usage: installed-instructions\.mjs/);
  }
});
