// Tests for scripts/lean/installed-state.mjs (#3060 slice 3): how much of the startup gap between two installed
// project roots comes from the docs/state.md excerpt. Synthetic project roots only, built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { compare, format, gap } from "../../scripts/lean/installed-state.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/installed-state.mjs", import.meta.url));

// 8,709 B of shared instructions: Codex reads AGENTS.md (8,709 B), Claude Code reads CLAUDE.md's import of it
// (8,709 B plus the trailing newline of the import line, 8,710 B).
const AGENTS = `# Rules\n${"a".repeat(8700)}\n`;
const STATE = "# State\n\nGoal: ship.\n";
const SECRET = "private-roadmap-line";
// The grown excerpt adds one 119-character line and its newline: exactly 120 UTF-8 bytes.
const GROWN = `${STATE}${SECRET}${"x".repeat(119 - SECRET.length)}\n`;
const HOOK = JSON.stringify({ hooks: "node .claude/hooks/session-start.mjs" });

function project(state, { agents = AGENTS, codexHook = HOOK } = {}) {
  const dir = tmp("onrails-lean-state-");
  put(dir, "CLAUDE.md", "@AGENTS.md\n");
  put(dir, "AGENTS.md", agents);
  put(dir, ".claude/settings.json", HOOK);
  if (codexHook !== null) put(dir, ".codex/hooks.json", codexHook);
  if (state !== null) put(dir, "docs/state.md", state);
  return dir;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1913103-1: WHEN the state excerpt grows by 120 B THEN 120 B is from the excerpt, 0 from fixed text, with and without the limit", () => {
  const base = project(STATE);
  const grown = project(GROWN);
  const result = compare(base, grown);
  assert.deepEqual([result.targets, result.measured, result.unavailable, result.limit], [2, 2, 0, 8958]);
  const [claude, codex] = result.rows;
  // Fixed hook text: 162 B on both sides. Excerpt: 20 B -> 140 B. Everything else: the shared instructions.
  assert.deepEqual(claude, {
    target: "claude-code",
    status: "measured",
    base: { fixed: 162, excerpt: 20, other: 8710, total: 8892 },
    project: { fixed: 162, excerpt: 140, other: 8710, total: 9012 },
    change: { excerpt: 120, fixed: 0, other: 0, total: 120 },
    aboveLimit: { withExcerptChange: 54, withoutExcerptChange: 0 },
  });
  assert.deepEqual(codex.change, { excerpt: 120, fixed: 0, other: 0, total: 120 });
  assert.deepEqual([codex.base.total, codex.project.total], [8891, 9011]);
  assert.deepEqual(codex.aboveLimit, { withExcerptChange: 53, withoutExcerptChange: 0 });

  // A lower limit leaves the project over either way: the two differ by exactly the 120 B excerpt change.
  assert.deepEqual(compare(base, grown, 8850).rows[1].aboveLimit, { withExcerptChange: 161, withoutExcerptChange: 41 });

  const out = run("--base", base, "--project", grown);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^claude-code: total 8892 -> 9012 \(\+120\)$/m);
  assert.match(out.stdout, /^ {2}state excerpt \+120 {2}fixed hook text 0 {2}instructions and skills 0$/m);
  assert.match(out.stdout, /^ {2}above the limit: 54 B with the excerpt change, 0 B without it$/m);
  assert.match(out.stdout, /^ {2}above the limit: 53 B with the excerpt change, 0 B without it$/m);
  assert.match(out.stdout, /^measured: 2 of 2 targets /m);
  // Counts only: no state text and no path.
  for (const leak of [SECRET, "Goal: ship", base, grown]) assert.equal(out.stdout.includes(leak), false, leak);

  const json = run("--json", "--base", base, "--project", grown);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), result);
  assert.equal(json.stdout.includes(SECRET), false);
});

test("AC-1913103-2: WHEN the required evidence is absent THEN the target is unavailable and out of the measured denominator", () => {
  const base = project(STATE);
  const noState = project(null);
  const noCodexHook = project(GROWN, { codexHook: null });

  assert.equal(gap(noState, "codex"), "no docs/state.md");
  assert.equal(gap(noCodexHook, "codex"), ".codex/hooks.json does not run the SessionStart hook");
  assert.equal(gap(join(base, "absent"), "codex"), "root is not a directory");

  const both = compare(base, noState);
  assert.deepEqual([both.measured, both.unavailable], [0, 2]);
  assert.deepEqual(both.rows[0], { target: "claude-code", status: "unavailable", reason: "project: no docs/state.md" });
  assert.equal("change" in both.rows[1], false, "an unavailable target never reports a zero difference");

  const partial = compare(base, noCodexHook);
  assert.deepEqual([partial.targets, partial.measured, partial.unavailable], [2, 1, 1]);
  assert.deepEqual(partial.rows[0].change, { excerpt: 120, fixed: 0, other: 0, total: 120 });
  assert.equal(partial.rows[1].status, "unavailable");
  assert.match(format(partial), /^codex: unavailable \(project: \.codex\/hooks\.json does not run the SessionStart hook\)$/m);
  assert.match(format(partial), /^measured: 1 of 2 targets /m);

  const out = run("--base", join(base, "absent"), "--project", noCodexHook);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /^claude-code: unavailable \(base: root is not a directory\)$/m);
  assert.match(out.stdout, /^codex: unavailable \(base: root is not a directory; project: \.codex\/hooks\.json does not run/m);
  assert.match(out.stdout, /^measured: 0 of 2 targets /m);
});

test("bad arguments exit 2 with usage", () => {
  for (const args of [[], ["--base", "a"], ["--project", "b"], ["--base", "a", "--project"], ["--bogus", "--base", "a", "--project", "b"]]) {
    const out = run(...args);
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /^usage: installed-state\.mjs/);
  }
});
