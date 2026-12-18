// #2478: scripts/lean/context-size.mjs measures what onRails loads before an agent's first user turn, per target.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { appendFileSync, cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureAll } from "../../scripts/lean/context-size.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts", "lean", "context-size.mjs");
// The files the script reads, copied so a test can change one without touching the checkout.
const READ = ["AGENTS.md", "CLAUDE.md", ".agents/skills", ".claude/skills", ".claude/settings.json", ".codex/hooks.json", "docs/state.md"];

function copyOfRepo() {
  const root = tmp("onrails-context-size-");
  for (const path of READ) if (existsSync(join(REPO, path))) cpSync(join(REPO, path), join(root, path), { recursive: true });
  return root;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
const totals = (report) => Object.fromEntries(report.targets.map((t) => [t.target, t.bytes]));

test("AC-2478-1: WHEN the script runs twice on the same commit THEN both runs print identical numbers", () => {
  for (const args of [[], ["--json"]]) {
    const first = run(args);
    const second = run(args);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout, second.stdout);
  }
  const report = JSON.parse(run(["--json"]).stdout);
  assert.deepEqual(report.targets.map((t) => t.target), ["claude-code", "codex"]);
  for (const t of report.targets) {
    assert.deepEqual(t.parts.map((p) => p.part), ["instructions", "skills", "hook"]);
    assert.equal(t.bytes, t.parts.reduce((sum, p) => sum + p.bytes, 0));
    assert.equal(t.tokens, Math.ceil(t.bytes / report.bytesPerToken));
    assert.ok(t.parts.every((p) => p.bytes > 0), JSON.stringify(t));
  }
});

test("AC-2478-2: WHEN 1 KB is added to AGENTS.md THEN each target's total rises by exactly 1 KB", () => {
  const root = copyOfRepo();
  const before = totals(measureAll(root));
  appendFileSync(join(root, "AGENTS.md"), "x".repeat(1023) + "\n");
  const after = totals(measureAll(root));
  for (const target of Object.keys(before)) assert.equal(after[target] - before[target], 1024, target);
});

test("WHEN CLAUDE.md imports AGENTS.md THEN Claude Code counts AGENTS.md's text in place of the import line", () => {
  const report = measureAll(copyOfRepo());
  const [claude, codex] = report.targets.map((t) => t.parts[0]);
  assert.equal(claude.source, "CLAUDE.md + AGENTS.md");
  assert.equal(codex.source, "AGENTS.md");
  assert.equal(claude.bytes, codex.bytes + 1, "CLAUDE.md is `@AGENTS.md` and a newline: only the newline adds a byte");
});

test("WHEN --root has no value THEN the script prints its usage and exits 2", () => {
  const r = run(["--root"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^Usage: node scripts\/lean\/context-size\.mjs/);
});
