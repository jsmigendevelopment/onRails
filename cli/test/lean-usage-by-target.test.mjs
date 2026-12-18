// #2669: scripts/lean/usage-by-target.mjs shows per-skill use for Claude Code and Codex side by side. Synthetic logs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { format, usageByTarget } from "../../scripts/lean/usage-by-target.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/usage-by-target.mjs", import.meta.url));
const NAMES = ["ask", "build", "qa"];
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const codexRead = (path) => JSON.stringify({
  type: "response_item",
  payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["bash", "-lc", `cat ${path}`] }) },
});

/** A skills folder holding only `NAMES`, plus one Claude log (ask twice) and one Codex log (build read once). */
function fixture() {
  const dir = tmp("onrails-usage-by-target-");
  for (const n of NAMES) mkdirSync(join(dir, "skills", n), { recursive: true });
  const claude = join(dir, "claude.jsonl");
  const codex = join(dir, "codex.jsonl");
  writeFileSync(claude, `${skill("ask")}\n${skill("ask")}\n`);
  writeFileSync(codex, `${codexRead(".agents/skills/build/SKILL.md")}\n`);
  return { skills: join(dir, "skills"), claude, codex };
}

const zero = { invocations: 0, loads: 0 };
const EXPECTED_TEXT = [
  "Skill use by target, from Claude Code 1 log files (2 lines) and Codex 1 log files (1 lines).",
  "",
  "| Skill | Claude Code invocations | Claude Code loads | Codex invocations | Codex loads | Total invocations | Total loads |",
  "|---|---|---|---|---|---|---|",
  "| ask | 2 | 0 | 0 | 0 | 2 | 0 |",
  "| build | 0 | 0 | 0 | 1 | 0 | 1 |",
  "| qa | 0 | 0 | 0 | 0 | 0 | 0 |",
  "| (other) | 0 | 0 | 0 | 0 | 0 | 0 |",
  "",
].join("\n");

test("AC-2669-1: two Claude ask invocations and one Codex build load land in their own columns, zeros opposite", () => {
  const f = fixture();
  const r = usageByTarget({ claude: [f.claude], codex: [f.codex] }, NAMES);
  assert.deepEqual(r.skills.ask, { claude: { invocations: 2, loads: 0 }, codex: zero, total: { invocations: 2, loads: 0 } });
  assert.deepEqual(r.skills.build, { claude: zero, codex: { invocations: 0, loads: 1 }, total: { invocations: 0, loads: 1 } });
  assert.deepEqual(r.skills.qa, { claude: zero, codex: zero, total: zero });
  assert.deepEqual(r.logs, { claude: { files: 1, lines: 2 }, codex: { files: 1, lines: 1 } });
  // Not an empty report, and not one global count split evenly across the targets.
  assert.notDeepEqual(r.skills.ask.claude, zero);
  assert.notDeepEqual(r.skills.ask.claude, r.skills.ask.codex);
  assert.equal(format(r), EXPECTED_TEXT);
});

test("AC-2669-1: the CLI prints the exact table for each group and the total, and exits 0", () => {
  const f = fixture();
  const res = spawnSync(process.execPath, [SCRIPT, "--skills", f.skills, "--claude", f.claude, "--codex", f.codex], { encoding: "utf8", env: safeEnv() });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, EXPECTED_TEXT);
  assert.doesNotMatch(res.stdout, /jsonl|onrails-usage-by-target|SKILL\.md/);
});

test("swapping the groups swaps the columns, so each count is tied to its target", () => {
  const f = fixture();
  const r = usageByTarget({ claude: [f.codex], codex: [f.claude] }, NAMES);
  assert.deepEqual(r.skills.ask, { claude: zero, codex: { invocations: 2, loads: 0 }, total: { invocations: 2, loads: 0 } });
  assert.deepEqual(r.skills.build, { claude: { invocations: 0, loads: 1 }, codex: zero, total: { invocations: 0, loads: 1 } });
});

test("a missing group, an unknown flag or a missing log path exits 2 without naming the path", () => {
  const f = fixture();
  const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", f.skills, ...args], { encoding: "utf8", env: safeEnv() });
  assert.equal(run(["--claude", f.claude]).status, 2);
  assert.equal(run(["--claude", f.claude, "--codex", f.codex, "--other"]).status, 2);
  const missing = run(["--claude", f.claude, "--codex", join(f.skills, "secret-project.jsonl")]);
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.doesNotMatch(missing.stderr, /secret-project/);
});
