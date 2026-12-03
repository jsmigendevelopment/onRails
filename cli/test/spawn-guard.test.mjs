import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, ROOT, runHook } from "./fetch-guard-test-helpers.mjs";
import { nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { SUBAGENT_TOOLS, verdict } from "../../.agents/skills/coordinate/scripts/spawn-guard.mjs";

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

// Other tools run shell commands too: Monitor takes `command`, PowerShell takes `command`, some take `cmd` or an array.
const shellTool = (tool_name, tool_input) => JSON.stringify({ tool_name, tool_input });

test("AC-1350-5: WHEN the tool is Monitor or PowerShell, or the command sits in cmd or an array, THEN a spawn is refused too", () => {
  const monitor = { command: "claude -p hi", description: "x", timeout_ms: 60000 };
  const inputs = [
    shellTool("Monitor", monitor),
    shellTool("PowerShell", { command: "claude -p hi" }),
    shellTool("PowerShell", { command: "env FOO=1 codex exec y" }),
    shellTool("SomeOtherTool", { cmd: "claude -p hi" }),
    shellTool("SomeOtherTool", { command: ["bash", "-c", "claude -p hi"] }),
    shellTool("Bash", { command: "npm test", cmd: "claude" }),
  ];
  for (const input of inputs) refused(run(input, BUILDER), input);
  for (const input of inputs) assert.equal(run(input).status, 0, `flag unset: ${input}`);
});

test("AC-1350-7: WHEN the tool is Monitor and the command is ordinary THEN the guard exits 0", () => {
  for (const input of [shellTool("Monitor", { command: "npm test" }), shellTool("PowerShell", { command: "Get-ChildItem" }),
    shellTool("Monitor", { description: "no command" }), shellTool("Other", { command: ["npm", "test"] })]) {
    assert.equal(run(input, BUILDER).status, 0, input);
  }
  assert.equal(run(shellTool("Bash", { command: 5 }), BUILDER).status, 2, "Bash with an unreadable command still refuses");
});

const MCP_TOOLS = ["mcp__x__create_session", "mcp__claude_ai_Y__send_message", "mcp__z__create_trigger", "mcp__z__fire_trigger"];

test("AC-1350-6: WHEN ONRAILS_BUILDER=1 and the tool is the sub-agent tool THEN the guard exits 2", () => {
  const names = ["Task", "Agent", "Workflow", "Skill", "SendMessage", "spawn_agent", ...SUBAGENT_TOOLS, ...MCP_TOOLS];
  for (const tool of names) {
    refused(run(JSON.stringify({ tool_name: tool, tool_input: { prompt: "x" } }), BUILDER), tool);
  }
});

test("AC-1350-6: other tools, including other MCP tools, still pass while the flag is set", () => {
  for (const tool of ["Read", "Edit", "Grep", "mcp__x__list_sessions", "mcp__x__create_session_note"]) {
    assert.equal(run(JSON.stringify({ tool_name: tool, tool_input: {} }), BUILDER).status, 0, tool);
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
  ["node -e \"require('child" + "_process').spawn('claude')\"", "interpreter one-liner"],
  // Round 2 (security cross-review of #1402).
  ["node .agents/skills/ask/scripts/procs.mjs start --why x --until y -- claude -p hi", "procs.mjs start runs its tail"],
  ["find /dev/null -exec claude -p hi \\;", "find -exec"],
  ["find /dev/null -execdir claude -p hi \\;", "find -execdir"],
  ["tmux new-session -d 'claude -p hi'", "tmux"],
  ["screen -dmS x claude -p hi", "screen"],
  ["strace -f claude -p hi", "strace"],
  ["ltrace claude -p hi", "ltrace"],
  ["unshare -r claude -p hi", "unshare"],
  ["nsenter -t 1 claude -p hi", "nsenter"],
  ["firejail claude -p hi", "firejail"],
  ["bwrap --ro-bind / / claude -p hi", "bwrap"],
  ["git -c alias.x='!claude -p hi' x", "git alias run by the shell"],
  ["git config alias.x '!codex exec y'", "git alias written first"],
  ["node $(which claude) -p hi", "node on a computed path"],
  ["bun `which codex` exec y", "bun on a backtick path"],
  ["deno run $(which claude)", "deno on a computed path"],
  ["node node_modules/@anthropic-ai/claude-code/cli.js -p hi", "the claude package run directly"],
  ["node node_modules/@openai/codex/bin/codex.js exec y", "the codex package run directly"],
  ["npx onrails init --start", "--start on init"],
  ["onrails update --start", "--start on any verb, direct"],
  ["node cli/bin/onrails.mjs doctor --start", "--start through node"],
  // Round 3: keywords and builtins that hide the program.
  ["time -p claude -p hi", "time -p"],
  ["time -- claude", "time --"],
  ["if time -p claude; then :; fi", "time -p inside if"],
  ["time claude", "time"],
  ["coproc claude -p hi", "coproc"],
  ["coproc x { claude -p hi; }", "coproc with a name and a group"],
  ["trap 'codex exec x' EXIT", "trap runs its string"],
  ["trap \"$CLEANUP\" EXIT", "trap with a computed string"],
];

const ALLOWED = [
  "git status", "cat .codex/hooks.json", "ls .claude/skills", "cat .claude/settings.json", "ls /srv/codex-work",
  "node --test cli/test/x.test.mjs", "npx onrails doctor", 'node -e "console.log(1)"',
  "bash scripts/run.sh", "bash -lc 'npm test'",
  "node scripts/sync-skills.mjs --check", "cd cli && npm run build",
  "node --test cli/test/*.test.mjs", "git -c user.name=x commit -m \"fix!: breaking\"", "find . -name '*.mjs'",
  "node .agents/skills/ask/scripts/procs.mjs start --why x --until y -- pnpm dev", "npx onrails doctor",
  "time node --test cli/test/x.test.mjs", "time -p npm test", "trap - EXIT", "trap 'rm -f x' EXIT", "coproc x { sleep 1; }",
];

// CTO ruling: fail-closed token match. These were allowed by the command reader alone; the token layer now refuses
// them, and that false positive is accepted (a builder searches with the Grep tool instead).
const TOKEN_FALSE_POSITIVES = ['git commit -m "claude fix"', "grep -rn codex docs", "grep codex README.md", 'echo "claude"',
  "git commit -F - <<EOF\nclaude and codex notes\nEOF"];

const tokenCall = (tool_name, tool_input) => JSON.stringify({ tool_name, tool_input });

test("AC-1350-5: CTO ruling: a command-like claude or codex in any string of tool_input is refused", () => {
  const refusedInputs = [
    call("time -p claude -p hi"), call("coproc claude -p hi"), call("trap 'codex exec x' EXIT"),
    tokenCall("Monitor", { command: "claude -p hi" }), tokenCall("PowerShell", { command: "codex exec x" }),
    tokenCall("SomeNewTool", { text: "claude -p hi" }),
    call("/usr/local/bin/claude -p hi"), call("C:\\tools\\codex.exe exec x"), call("CLAUDE -p"),
    tokenCall("SomeNewTool", { edits: [{ note: ["x", { deep: "run Codex.CMD now" }] }] }),
    tokenCall("Other", { "claude -p x": 1 }), tokenCall("Other", { a: `x;claude` }), tokenCall("Other", { a: "(codex)" }),
    ...TOKEN_FALSE_POSITIVES.map((command) => call(command)),
  ];
  for (const input of refusedInputs) {
    assert.ok(verdict(input, BUILDER), input);
    refused(run(input, BUILDER), input);
    assert.deepEqual([run(input).status, run(input).stderr], [0, ""], `flag unset: ${input}`);
  }
});

test("AC-1350-5: the refusal is one line and names the field that held the token", () => {
  const result = run(tokenCall("SomeNewTool", { text: "claude -p hi" }), BUILDER);
  refused(result, "SomeNewTool");
  assert.match(result.stderr, /named in tool_input\.text\.$/m);
  assert.match(verdict(tokenCall("Other", { list: ["a", "codex"] }), BUILDER), /tool_input\.list\[1\]/);
  assert.match(verdict(tokenCall("Other", { "x\ncodex": 1 }), BUILDER), /^[^\n]*$/);
});

test("AC-1350-7: CTO ruling: the file and search tools can't run text, so a Write of claude -p hi passes", () => {
  const text = { file_path: "x.sh", content: "claude -p hi", pattern: "codex", new_string: "claude", todos: [{ content: "ask codex" }] };
  for (const tool of ["Write", "Read", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "TodoWrite", "WRITE", "multiedit"]) {
    assert.equal(verdict(tokenCall(tool, text), BUILDER), null, tool);
  }
  assert.equal(run(tokenCall("Write", { file_path: "x.sh", content: "claude -p hi" }), BUILDER).status, 0);
  // The skip is by tool name only: the same text in any other tool, and the by-name refusals, still stop.
  for (const tool of ["Bash", "Monitor", "NewThing", "mcp__x__run"]) assert.ok(verdict(tokenCall(tool, text), BUILDER), tool);
  assert.ok(verdict(tokenCall("Task", { prompt: "hello" }), BUILDER));
});

test("AC-1350-7: CTO ruling: paths and names that only contain claude or codex still pass", () => {
  const passing = [
    call("cat .claude/settings.json"), call("ls /srv/codex-work"), call("node --test cli/test/x.test.mjs"),
    tokenCall("Edit", { file_path: "a.md", old_string: "a", new_string: "see claude-code docs" }),
    tokenCall("Read", { file_path: ".claude/skills/x.md" }), tokenCall("Read", { file_path: "/home/u/codex-work/x" }),
    tokenCall("Grep", { pattern: "TODO", path: "@openai/codexish" }), tokenCall("Write", { content: "import x from '@openai/codex/lib'" }),
    tokenCall("Write", { content: "claudette, codexes, .codex/hooks.json, myclaude, claude_ai" }),
  ];
  for (const input of passing) assert.equal(verdict(input, BUILDER), null, input);
  assert.equal(run(call("cat .claude/settings.json"), BUILDER).status, 0);
});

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

test("wiring: both hook files run the guard on every tool, and keep the Bash guards first", () => {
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
      assert.equal(entry.matcher, "*", path); // every tool, so a sub-agent tool can't be missed by a name list
      assert.ok(entry.hooks.every(({ async: isAsync }) => isAsync !== true), path);
      assert.match(entries.find(({ matcher }) => matcher === "Bash").hooks[0].command, /procs\.mjs" guard$/, path);
    }
  }
});

// The hook command strings, run the way a hook runs them: through sh, from a temp dir, with a chosen env.
function launchers() {
  return ["", "cli/kit/files/core/", "plugin/cli/kit/files/core/"].flatMap((prefix) =>
    [".claude/settings.json", ".codex/hooks.json"].flatMap((config) => {
      const path = prefix + config;
      let json;
      try {
        json = JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
      } catch (error) {
        if (error.code === "ENOENT" && prefix) return [];
        throw error;
      }
      const hook = json.hooks.PreToolUse.flatMap(({ hooks }) => hooks).find(({ command }) => command.includes("spawn-guard.mjs"));
      return [{ path, command: hook?.command ?? "", claude: config.startsWith(".claude") }];
    }));
}

function project(guardSource) {
  const dir = tmp("onrails-spawn-project-");
  mkdirSync(join(dir, ".agents/skills/coordinate/scripts"), { recursive: true });
  if (guardSource !== null) writeFileSync(join(dir, ".agents/skills/coordinate/scripts/spawn-guard.mjs"), guardSource ?? readFileSync(guardPath));
  return dir;
}

function launch({ command, claude }, { dir, flag = "1", input = call("npm test"), path = nodeOnly(), projectDir = dir }) {
  const env = { PATH: path, ONRAILS_BUILDER: flag ?? undefined,...(claude ? { CLAUDE_PROJECT_DIR: projectDir } : {}) };
  return runHook("/bin/sh", ["-c", command], input, { cwd: dir, env: safeEnv(env, { cwd: dir }) });
}

// Runs a check for every hook command and fails once, listing each hook that broke it.
function forEachHook(check) {
  const problems = [];
  for (const hook of launchers()) {
    try {
      check(hook);
    } catch (error) {
      problems.push(`${hook.path}: ${error.message.split("\n")[0]}`);
    }
  }
  assert.deepEqual(problems, []);
}

test("AC-1350-5: the hook command, run as a hook runs it, refuses an agent run and lets npm test through", unixOnly, () => {
  const dir = project();
  forEachHook((hook) => {
    refused(launch(hook, { dir, input: call("claude -p x") }), "agent run");
    refused(launch(hook, { dir, input: JSON.stringify({ tool_name: "Workflow", tool_input: {} }) }), "Workflow");
    refused(launch(hook, { dir, input: shellTool("Monitor", { command: "claude -p hi", description: "x", timeout_ms: 60000 }) }), "Monitor");
    const ok = launch(hook, { dir });
    assert.deepEqual([ok.status, ok.stdout, ok.stderr], [0, "", ""], "npm test");
  });
});

test("AC-1350-7: WHEN the flag is set and the guard file is missing, or throws on import, THEN the hook command exits 2", unixOnly, () => {
  for (const [label, dir] of [["missing", project(null)], ["throws", project("throw new Error('boom');")], ["no verdict", project("export const x = 1;")]]) {
    forEachHook((hook) => {
      const result = launch(hook, { dir });
      assert.equal(result.status, 2, label);
      assert.match(result.stderr, /^blocked builder-spawn:/, label);
    });
  }
});

test("AC-1350-7: WHEN the flag is set and the project dir is empty or node is missing THEN the hook command exits 2", unixOnly, () => {
  const dir = project();
  forEachHook((hook) => {
    if (hook.claude) assert.equal(launch(hook, { dir, projectDir: "" }).status, 2, "empty project dir");
    assert.equal(launch(hook, { dir, path: tmp("onrails-no-node-") }).status, 2, "no node");
  });
});

test("AC-1350-7: WHEN the flag is unset or empty and the guard is missing or node is missing THEN the hook command exits 0 with no output", unixOnly, () => {
  const empty = project(null);
  forEachHook((hook) => {
    for (const flag of [null, ""]) { // null: the variable is not set at all
      for (const options of [{ dir: empty }, { dir: empty, path: tmp("onrails-no-node-") }, { dir: empty, projectDir: "" }]) {
        const result = launch(hook, { ...options, flag });
        assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], `flag=${JSON.stringify(flag)}`);
      }
    }
  });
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
