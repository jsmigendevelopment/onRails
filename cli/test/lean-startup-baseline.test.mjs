// Tests for scripts/lean/startup-baseline.mjs (#2664): two kit roots measured by the same context-size.mjs, then
// compared by context-delta.mjs. Synthetic scratch kits only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare } from "../../scripts/lean/context-delta.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/startup-baseline.mjs", import.meta.url));
const ADDED = `${"x".repeat(199)}\n`; // 200 bytes

/** A scratch kit both targets read: CLAUDE.md imports AGENTS.md, one skill each, hooks that run session-start. */
function kit() {
  const root = tmp("onrails-startup-baseline-");
  put(root, "AGENTS.md", "# Kit rules\n\nRead the docs before you build.\n");
  put(root, "CLAUDE.md", "@AGENTS.md\n\nClaude Code only: keep replies short.\n");
  put(root, ".claude/skills/build/SKILL.md", "---\nname: build\ndescription: Use when implementing one issue.\n---\n\nBody.\n");
  put(root, ".agents/skills/build/SKILL.md", "---\nname: build\ndescription: Use when implementing one issue.\n---\n\nBody.\n");
  put(root, ".agents/skills/ask/SKILL.md", "---\nname: ask\ndescription: Use when an agent needs the person.\n---\n\nBody.\n");
  put(root, ".claude/settings.json", '{"hooks":{"SessionStart":[{"command":"node .claude/hooks/session-start.mjs"}]}}\n');
  put(root, ".codex/hooks.json", '{"SessionStart":[{"command":"node .claude/hooks/session-start.mjs"}]}\n');
  put(root, "docs/state.md", "# State\n\nNothing waiting.\n");
  return root;
}

/** A copy of `root` whose `file` is its old text plus the 200 added bytes. */
function withAddition(root, file) {
  const copy = tmp("onrails-startup-candidate-");
  cpSync(root, copy, { recursive: true });
  put(copy, file, readFileSync(join(root, file), "utf8") + ADDED);
  return copy;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
const savedBy = (delta) => Object.fromEntries(delta.targets.map((t) => [t.target, Object.fromEntries([...t.components.map((c) => [c.component, c.saved]), ["total", t.saved]])]));

test("AC-2664-1: WHEN two scratch kits differ only by a 200-byte addition to the imported root instructions THEN each importing target shows 200 bytes of growth and zero change to listings or hook output", () => {
  const baseline = kit();
  const candidate = withAddition(baseline, "AGENTS.md");
  const ids = ["--baseline-id", "aaa111", "--candidate-id", "bbb222"];

  const out = run("--baseline", baseline, "--candidate", candidate, ...ids);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    "baseline  aaa111",
    "candidate bbb222",
    "",
    "Bytes saved before the first user turn (before minus after; negative means it grew)",
    "",
    "claude-code",
    "  before     after     saved",
    "      85       285      -200  instructions",
    "      42        42         0  skill listings",
    "     187       187         0  hook output",
    "     314       514      -200  total",
    "",
    "codex",
    "  before     after     saved",
    "      45       245      -200  instructions",
    "      85        85         0  skill listings",
    "     187       187         0  hook output",
    "     317       517      -200  total",
    "",
  ].join("\n"));

  const pair = JSON.parse(run("--json", "--baseline", baseline, "--candidate", candidate, ...ids).stdout);
  assert.deepEqual([pair.baseline.id, pair.candidate.id], ["aaa111", "bbb222"]);
  assert.deepEqual(savedBy(pair.delta), {
    "claude-code": { instructions: -200, "skill listings": 0, "hook output": 0, total: -200 },
    codex: { instructions: -200, "skill listings": 0, "hook output": 0, total: -200 },
  });
  // The snapshots stay readable by context-delta.mjs, which gives the same answer.
  assert.deepEqual(compare(pair.baseline.snapshot, pair.candidate.snapshot), pair.delta);
});

test("AC-2664-1: WHEN only Claude Code's own file grows THEN only that target moves, so the report is per target, not empty and not an average", () => {
  const baseline = kit();
  const candidate = withAddition(baseline, "CLAUDE.md");
  const pair = JSON.parse(run("--json", "--baseline", baseline, "--candidate", candidate, "--baseline-id", "a", "--candidate-id", "b").stdout);
  assert.deepEqual(savedBy(pair.delta), {
    "claude-code": { instructions: -200, "skill listings": 0, "hook output": 0, total: -200 },
    codex: { instructions: 0, "skill listings": 0, "hook output": 0, total: 0 },
  });
  const same = JSON.parse(run("--json", "--baseline", baseline, "--candidate", baseline, "--baseline-id", "a", "--candidate-id", "a").stdout);
  assert.ok(same.delta.targets.every((t) => t.saved === 0 && t.before > 0), "an unchanged kit measures nonzero bytes and zero change");
});

test("the output holds kit ids and counts only, never root paths or sources", () => {
  const baseline = kit();
  const out = run("--json", "--baseline", baseline, "--candidate", baseline, "--baseline-id", "a", "--candidate-id", "b");
  assert.equal(out.status, 0, out.stderr);
  assert.ok(!out.stdout.includes(baseline), "no root path");
  assert.doesNotMatch(out.stdout, /"source"|AGENTS\.md|state\.md/);
  const text = run("--baseline", baseline, "--candidate", baseline, "--baseline-id", "a", "--candidate-id", "b").stdout;
  assert.ok(!text.includes(baseline));
});

test("a kit outside a git checkout gets the id unknown", () => {
  const baseline = kit();
  const out = run("--baseline", baseline, "--candidate", baseline);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^baseline  unknown\ncandidate unknown\n/);
});

test("bad arguments exit 2", () => {
  const baseline = kit();
  for (const args of [[], ["--baseline", baseline], ["--baseline", baseline, "--candidate"], ["--nope", "x", "--baseline", baseline, "--candidate", baseline]]) {
    const out = run(...args);
    assert.equal(out.status, 2, JSON.stringify(args));
    assert.match(out.stderr, /^usage: startup-baseline\.mjs/);
  }
  const missing = run("--baseline", baseline, "--candidate", join(baseline, "missing"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /candidate root is not a folder/);
  const badId = run("--baseline", baseline, "--candidate", baseline, "--baseline-id", "../private/name");
  assert.equal(badId.status, 2);
  assert.match(badId.stderr, /baseline id must be a revision or short label/);
});
