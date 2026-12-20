// #3339 slice 5: the m1-busy-hosts example, replayed with the real usage-by-target.mjs CLI. Synthetic logs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const EX = "scripts/lean/examples/m1-busy-hosts";
const ARGS = ["scripts/lean/usage-by-target.mjs", "--skills", `${EX}/skills`, "--claude", `${EX}/claude`, "--codex", `${EX}/codex`];
const run = (extra = []) => spawnSync(process.execPath, [...ARGS, ...extra], { cwd: REPO, encoding: "utf8", env: safeEnv() });

// Independent expected result, worked by hand from the example's inputs: two Skill calls for build in the Claude Code
// transcript, one `cat .agents/skills/build/SKILL.md` in the Codex rollout.
const EXPECTED_TEXT = [
  "Skill use by target, from Claude Code 1 log files (2 lines) and Codex 1 log files (1 lines).",
  "",
  "| Skill | Claude Code invocations | Claude Code loads | Codex invocations | Codex loads | Total invocations | Total loads |",
  "|---|---|---|---|---|---|---|",
  "| build | 2 | 0 | 0 | 1 | 2 | 1 |",
  "| (other) | 0 | 0 | 0 | 0 | 0 | 0 |",
  "",
].join("\n");
const zero = { invocations: 0, loads: 0 };

test("AC-3339-5: two Claude Code build invocations and one Codex entry read land under their own hosts", () => {
  const res = run(["--json"]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.deepEqual(r.logs, { claude: { files: 1, lines: 2 }, codex: { files: 1, lines: 1 } });
  assert.deepEqual(r.skills.build, {
    claude: { invocations: 2, loads: 0 },
    codex: { invocations: 0, loads: 1 },
    total: { invocations: 2, loads: 1 },
  });
  assert.deepEqual(r.skills["(other)"], { claude: zero, codex: zero, total: zero });
  assert.deepEqual(Object.keys(r.skills), ["build", "(other)"]);
});

test("AC-3339-5: the CLI prints the exact worked table, not just exit 0", () => {
  const res = run();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, EXPECTED_TEXT);
});

test("AC-3339-5: the README's command and worked result match the real run", () => {
  const readme = readFileSync(new URL(`../../${EX}/README.md`, import.meta.url), "utf8");
  assert.ok(readme.includes(`node ${ARGS.join(" ")}`), "README shows the copyable command");
  const worked = /## Worked result\n\n```\n([\s\S]*?)```/.exec(readme);
  assert.ok(worked, "README has a worked result block");
  assert.equal(worked[1], EXPECTED_TEXT);
});

test("catches: swapped host groups move the counts to the other columns", () => {
  const swapped = ["scripts/lean/usage-by-target.mjs", "--json", "--skills", `${EX}/skills`, "--claude", `${EX}/codex`, "--codex", `${EX}/claude`];
  const res = spawnSync(process.execPath, swapped, { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(res.status, 0, res.stderr);
  const build = JSON.parse(res.stdout).skills.build;
  assert.notDeepEqual(build.claude, { invocations: 2, loads: 0 });
  assert.deepEqual(build.codex, { invocations: 2, loads: 0 });
});
