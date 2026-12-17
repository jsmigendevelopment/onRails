// Tests for #2040: the rule-15 guard read a tool call's command only from tool_input.command, so a command under another key (Codex's
// exec_command sends `cmd`) or a list it can't read as plain words passed. Now every value but a known option is read, and a call it
// can't read in full is blocked. The hook's path: procs.mjs guard, fed hook JSON on stdin; nothing the JSON names is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { guardMessage } from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SHELL_TOOLS = ["Bash", "shell", "local_shell", "exec_command"];

function hook(call) {
  const home = tmp("procs-call-keys-home-"), input = typeof call === "string" ? call : JSON.stringify({ cwd: ROOT, ...call });
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}
const says = (tool_name, tool_input) => guardMessage({ tool_name, tool_input }, "node procs.mjs");

// The issue's "Try it" calls, each exit 0 on main 0b3e86c3.
const TRY_IT = [{ cmd: "pnpm dev" }, { cmd: ["pnpm", "dev"] }, { command: ["bash", "-c", "pnpm dev", "x", "y"] }, { command: ["pnpm", { a: 1 }, "dev"] }];

test("AC-2040-1: WHEN the guard gets any call in \"Try it\" THEN it blocks it (exit 2)", () => {
  for (const tool_input of TRY_IT) {
    const run = hook({ tool_name: "exec_command", tool_input });
    assert.equal(run.status, 2, JSON.stringify(tool_input));
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^Blocked, and nothing ran: /, JSON.stringify(tool_input));
    for (const tool of SHELL_TOOLS) assert.notEqual(says(tool, tool_input), null, `${tool} ${JSON.stringify(tool_input)}`);
  }
  // A command it reads gets the registry line for the words that run, as the call would run them; one it can't read gets no line to run.
  assert.match(hook({ tool_name: "exec_command", tool_input: TRY_IT[1] }).stderr, /-- pnpm dev\n/);
  assert.match(hook({ tool_name: "exec_command", tool_input: TRY_IT[2] }).stderr, /-- bash -c 'pnpm dev' x y\n/);
  assert.doesNotMatch(hook({ tool_name: "exec_command", tool_input: TRY_IT[3] }).stderr, /start --why/);
});

test("AC-2040-2: WHEN the guard gets `[\"grep\", \"-c\", \"x\", \"f\"]` THEN it allows it, as main does", () => {
  const run = hook({ tool_name: "exec_command", tool_input: { command: ["grep", "-c", "x", "f"] } });
  assert.deepEqual([run.status, run.stdout, run.stderr], [0, "", ""]);
  for (const tool of SHELL_TOOLS) assert.equal(says(tool, { command: ["grep", "-c", "x", "f"] }), null, tool);
});

// Threat 1: a shell call whose command the guard can't read in full never passes: an unknown key, a list word that isn't a string,
// `bash -c` with words after its text, and words before a last `-c` that run without a shell.
test("#2040 threat 1: a command under any key, as text or a list, is read, and one it can't read in full is blocked", () => {
  const blocked = [
    { cmd: "vite preview --port 4211" }, { script: "pnpm dev" }, { args: ["pnpm", "dev"] }, { cmd: "git status", argv: ["pnpm", "dev"] },
    { cmd: "pnpm dev", workdir: "/tmp", yield_time_ms: 1000, max_output_tokens: 100, login: true },
    { command: ["bash", "-lc", "pnpm dev", "x"] }, { command: ["env", "bash", "-c", "pnpm dev", "x"] }, { command: ["sh", "-c", "pnpm dev", "sh"] },
    { command: ["node", "--run", "dev", "-c", "echo"] }, { command: ["pnpm", 42, "dev"] }, { command: ["pnpm", null] }, { command: ["pnpm", ["dev"]] },
    { command: { argv: ["pnpm", "dev"] } }, { command: "git status", env: { NODE_OPTIONS: "--watch" } }, { cmd: ["git", "status"], extra: {} },
  ];
  for (const tool_input of blocked) {
    assert.equal(hook({ tool_name: "exec_command", tool_input }).status, 2, JSON.stringify(tool_input));
    for (const tool of SHELL_TOOLS) assert.notEqual(says(tool, tool_input), null, `${tool} ${JSON.stringify(tool_input)}`);
  }
  // The tool input itself as text or a list is read the same way.
  for (const tool_input of ["pnpm dev", ["pnpm", "dev"], ["bash", "-c", "pnpm dev", "x"]]) assert.notEqual(says("exec_command", tool_input), null, JSON.stringify(tool_input));
  assert.equal(says("exec_command", [{ a: 1 }])?.startsWith("Blocked, and nothing ran: the guard can't read"), true);
  // run_in_background reaches a command under another key.
  assert.notEqual(says("Bash", { cmd: "./serve-it.sh", run_in_background: true }), null);
});

test("#2040: a known option never counts as a command, and calls main allows still pass", () => {
  const allowed = [
    { command: "git status", description: "pnpm dev", timeout: 5000, dangerouslyDisableSandbox: true },
    { cmd: "git status", workdir: "/tmp", yield_time_ms: 1000, max_output_tokens: 100, login: true, with_escalated_permissions: false, justification: "pnpm dev" },
    { command: ["bash", "-lc", "git status"], workdir: "/tmp", timeout_ms: 1000, sandbox_permissions: "use_default" }, { command: ["bash", "-c", "ls", "x"] },
    { command: [] }, { command: 42 }, { cmd: null }, { file_path: "x" }, {},
  ];
  for (const tool_input of allowed) {
    assert.equal(hook({ tool_name: "exec_command", tool_input }).status, 0, JSON.stringify(tool_input));
    for (const tool of SHELL_TOOLS) assert.equal(says(tool, tool_input), null, `${tool} ${JSON.stringify(tool_input)}`);
  }
  // Other tools are not this hook's, whatever their input holds.
  for (const tool_input of TRY_IT) assert.equal(says("Read", tool_input), null, JSON.stringify(tool_input));
});

// Threat 2: nothing main blocks may be allowed. Each command main blocks as text stays blocked under `command`, under `cmd`, through
// `bash -lc`, and as its words in a list.
const MAIN_BLOCKS = ["pnpm dev", "npm run dev", "pnpm exec vite preview --port 4211", "node --watch app.js", "node --run dev", "npx vite", "vitest --watch", "nodemon app.js"];

test("#2040 threat 2: every command main blocks stays blocked, under any key and in any list shape", () => {
  for (const command of MAIN_BLOCKS) {
    assert.notEqual(says("Bash", { command }), null, `main blocks ${command}`);
    for (const tool_input of [{ command }, { cmd: command }, { command: ["bash", "-lc", command] }, { cmd: ["bash", "-c", command] },
      { command: command.split(" ") }, { cmd: command.split(" ") }, { command: ["bash", "-c", command, "bash"] }]) {
      for (const tool of SHELL_TOOLS) assert.notEqual(says(tool, tool_input), null, `${tool} ${JSON.stringify(tool_input)}`);
    }
  }
});
