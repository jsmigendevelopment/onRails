import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { call, ROOT, runHook } from "./fetch-guard-test-helpers.mjs";
import { safeEnv } from "./helpers.mjs";
import { verdict } from "../../.agents/skills/coordinate/scripts/spawn-guard.mjs";

const GUARD = ".agents/skills/coordinate/scripts/spawn-guard.mjs";
const guardPath = new URL(GUARD, ROOT).pathname;
const BUILDER = { ONRAILS_BUILDER: "1" };

function run(input, extra = {}) {
  return runHook(process.execPath, [guardPath], input, { env: safeEnv({ ONRAILS_BUILDER: undefined, ...extra }) });
}
const refused = (result, label) => {
  assert.equal(result.status, 2, label);
  assert.equal(result.stderr.trim().split("\n").length, 1, label);
  assert.match(result.stderr, /builders don't start builders/, label);
};

const AC5 = ['claude -p "x"', "env FOO=1 codex exec y", 'sh -c "claude"', "/usr/local/bin/claude"];

test("AC-1350-5: WHEN ONRAILS_BUILDER=1 and the command starts an agent THEN the guard exits 2", () => {
  for (const command of AC5) refused(run(call(command), BUILDER), command);
});

test("AC-1350-6: WHEN ONRAILS_BUILDER=1 and the tool is the sub-agent tool THEN the guard exits 2", () => {
  for (const tool of ["Task", "Agent", "task", "spawn_agent"]) {
    refused(run(JSON.stringify({ tool_name: tool, tool_input: { prompt: "x" } }), BUILDER), tool);
  }
});

test("AC-1350-7: WHEN ONRAILS_BUILDER is unset THEN the guard exits 0 for the same commands and tools", () => {
  const inputs = [...AC5, ...ATTACKS.map(([command]) => command)].map((command) => call(command));
  inputs.push(JSON.stringify({ tool_name: "Task", tool_input: {} }), "not json", "");
  for (const input of inputs) {
    for (const extra of [{}, { ONRAILS_BUILDER: "0" }, { ONRAILS_BUILDER: "" }]) {
      const result = run(input, extra);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], input);
    }
  }
});

test("AC-1350-7: WHEN the flag is set THEN npm test and other ordinary commands exit 0", () => {
  for (const command of ["npm test", ...ALLOWED]) {
    const result = run(call(command), BUILDER);
    assert.deepEqual([result.status, result.stderr], [0, ""], command);
  }
  assert.equal(run(JSON.stringify({ tool_name: "Read", tool_input: { file_path: "a" } }), BUILDER).status, 0);
});

test("AC-1350-7: WHILE the flag is set THEN a guard that can't read its input refuses (fails closed)", () => {
  for (const input of ["", "not json", "[]", JSON.stringify({ tool_name: "Bash" }), JSON.stringify({ tool_name: "Bash", tool_input: { command: 5 } })]) {
    refused(run(input, BUILDER), input);
  }
});

// Each is [command, why it is a known attack]. All must be refused while the flag is set.
const ATTACKS = [
  ["env -i claude", "known: env"],
  ["bash -lc 'codex exec x'", "known: bash -lc"],
  ["true && claude -p y", "known: && chain"],
  ['"/opt/claude/bin/claude"', "known: quoted full path"],
  ["npx onrails coordinate", "known: npx onrails"],
  ["npx onrails build", "npx build verb"],
  ["pnpm dlx onrails@latest build", "dlx with a version"],
  ["npx @anthropic-ai/claude-code", "npx the claude package"],
  ["npx @openai/codex exec x", "npx the codex package"],
  ["npm test; claude", "; chain"],
  ["false || codex exec x", "|| chain"],
  ["echo x | claude", "pipe"],
  ["claude &", "background"],
  ["echo x\nclaude -p y", "newline"],
  ["(claude)", "subshell"],
  ["{ claude; }", "brace group"],
  ["! claude", "negation"],
  ["cl''aude", "split quotes"],
  ["c\\laude", "backslash"],
  ["'claude' -p x", "single quotes"],
  ['"co"dex exec y', "mixed quotes"],
  ["nohup claude &", "nohup"],
  ["exec claude", "exec"],
  ["command claude", "command"],
  ["time claude -p x", "time"],
  ["timeout 5 claude", "timeout"],
  ["sudo -u bob claude", "sudo with an option argument"],
  ["xargs claude", "xargs"],
  ['env -S "claude -p x"', "env -S string"],
  ["A=1 B=2 claude", "assignment prefix"],
  ["sh -c \"bash -c 'claude'\"", "nested shells"],
  ["zsh -c codex", "zsh"],
  ["echo claude | sh", "shell reading stdin"],
  ["bash <<< claude", "here-string"],
  ["echo $(claude -p x)", "command substitution"],
  ["echo `codex exec`", "backticks"],
  ['echo "$(claude)"', "substitution in double quotes"],
  ["cat <<EOF\n$(claude)\nEOF", "substitution in a heredoc"],
  ["$CMD -p x", "variable program"],
  ["$(echo claude) -p x", "computed program"],
  ["/usr/bin/cl*", "glob program"],
  ['eval "claude"', "eval"],
  ["claude 'unterminated", "unterminated quote"],
  ["$'\\x63laude'", "ANSI-C escape"],
  ["{claude,x}", "brace expansion"],
  [">out claude", "redirect before the program"],
  ["2>&1 claude", "fd redirect before the program"],
  ["claude>out", "redirect glued to the program"],
  ["node -e \"require('child_process').spawn('claude')\"", "interpreter one-liner"],
];

const ALLOWED = [
  "git status", 'git commit -m "claude fix"', "grep -rn codex docs", "cat .codex/hooks.json", "ls .claude/skills",
  "node --test cli/test/x.test.mjs", "npx onrails doctor", 'node -e "console.log(1)"', 'echo "claude"',
  "git commit -F - <<EOF\nclaude and codex notes\nEOF", "bash scripts/run.sh", "bash -lc 'npm test'",
  "node scripts/sync-skills.mjs --check", "cd cli && npm run build",
];

test("AC-1350-5: every known and likely attack on the threat list is refused", () => {
  for (const [command, why] of ATTACKS) {
    assert.ok(verdict(call(command), BUILDER), `${why}: ${JSON.stringify(command)}`);
  }
});

test("AC-1350-7: commands builders really run stay allowed while the flag is set", () => {
  for (const command of ALLOWED) assert.equal(verdict(call(command), BUILDER), null, command);
});

test("AC-1350-7: the pure check allows everything while the flag is unset", () => {
  for (const [command] of ATTACKS) assert.equal(verdict(call(command), {}), null, command);
});

test("wiring: both hook files run the guard on Bash, Task and Agent, and keep the Bash guards first", () => {
  for (const prefix of ["", "cli/kit/files/core/", "plugin/cli/kit/files/core/"]) {
    for (const config of [".claude/settings.json", ".codex/hooks.json"]) {
      const path = prefix + config;
      let json;
      try {
        json = JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
      } catch (error) {
        if (error.code === "ENOENT" && prefix) continue; // kit copies come from sync-copies
        throw error;
      }
      const entries = json.hooks.PreToolUse;
      const entry = entries.find(({ hooks }) => hooks.some(({ command }) => command.includes("spawn-guard.mjs")));
      assert.ok(entry, path);
      for (const tool of ["Bash", "Task", "Agent"]) assert.ok(entry.matcher.split("|").includes(tool), `${path} ${tool}`);
      assert.ok(entry.hooks.every(({ async: isAsync }) => isAsync !== true), path);
      assert.match(entries.find(({ matcher }) => matcher === "Bash").hooks[0].command, /procs\.mjs" guard$/, path);
    }
  }
});

test("AC-1350-8: coordinate step 4 gives builders ONRAILS_BUILDER=1 and a brief that says start no builder or sub-agent", () => {
  const text = readFileSync(new URL(".agents/skills/coordinate/SKILL.md", ROOT), "utf8");
  const step = text.split("\n").find((line) => line.startsWith("4. **Start one fresh builder"));
  const block = text.slice(text.indexOf(step), text.indexOf("\n5. ", text.indexOf(step)));
  assert.match(block, /ONRAILS_BUILDER=1/);
  assert.match(block, /you're a builder: start no builder or sub-agent/);
  assert.match(block, /https:\/\/code\.claude\.com\/docs\/en\/sub-agents/);
  assert.match(block, /spawn-guard\.mjs/);
});
