// #1796: the tool hook that keeps agents out of .env and token files and out of .github/workflows/, in Claude Code and
// Codex. Each case is a seeded call the guard must block, next to a clean one it must let through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verdict } from "../../.agents/skills/ask/scripts/file-guard.mjs";
import { ROOT, runHook } from "./fetch-guard-test-helpers.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";

const GUARD = ".agents/skills/ask/scripts/file-guard.mjs";
const HOME = "/home/dev";
const CWD = "/home/dev/app";
const check = (tool_name, tool_input) => verdict({ tool_name, tool_input }, { home: HOME, cwd: CWD });
const bash = (command) => check("Bash", { command });

test("AC-1796-1: WHEN a command or a file tool reads a .env file THEN the guard blocks it", () => {
  for (const command of ["cat .env", "head -n 3 .env.local", "node --env-file=.env server.mjs", "grep KEY apps/web/.env.local",
    "cat .env*", "less ./.env", "cp .env.local /tmp/x", "[ -n \"$(cat .env)\" ]", "wc -c < .env.local", "cat .dev.vars"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
  for (const [tool, input] of [["Read", { file_path: `${CWD}/.env` }], ["Read", { file_path: ".env.local" }],
    ["Edit", { file_path: "apps/web/.env.local" }], ["Grep", { pattern: "KEY", path: ".env" }],
    ["Grep", { pattern: "KEY", glob: ".env*" }], ["Write", { file_path: ".env.local" }]]) {
    assert.match(check(tool, input) ?? "", /^blocked secret-read:/, `${tool} ${JSON.stringify(input)}`);
  }
});

test("AC-1796-1: WHEN a call reads a known token file THEN the guard blocks it", () => {
  for (const command of ["cat ~/.config/gh/hosts.yml", "cat $HOME/.npmrc", "cat /home/dev/.aws/credentials", "cat ~/.ssh/id_ed25519",
    "cat \"$HOME\"/.git-credentials", "cat ~/.codex/auth.json"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
  for (const path of [`${HOME}/.claude/.credentials.json`, `${HOME}/.config/gcloud/application_default_credentials.json`]) {
    assert.match(check("Read", { file_path: path }) ?? "", /^blocked secret-read:/, path);
  }
});

test("AC-1796-1: WHEN a call only names a .env file, or reads the example or code that says .env THEN the guard lets it through", () => {
  for (const command of ["test -f .env", "[ -f .env.local ] && echo yes", "ls -la .env.local 2>/dev/null", "cp .env.example .env.local",
    "git check-ignore -q .env.local", "rm .env.local", "chmod 600 .env.local", "cat .env.example", "find . -name .env",
    "grep -rn 'config.env' src", "grep -rn '\\.env' src", "node .agents/skills/ask/scripts/preflight.mjs", "ls ~/.ssh/",
    "cat ~/.ssh/id_ed25519.pub", "cat app/.npmrc", "git status"]) {
    assert.equal(bash(command), null, command);
  }
  for (const [tool, input] of [["Read", { file_path: ".env.example" }], ["Read", { file_path: "src/env.ts" }],
    ["Glob", { pattern: "**/.env*" }], ["Read", { file_path: `${CWD}/.npmrc` }], ["Grep", { pattern: "env", path: "src" }]]) {
    assert.equal(check(tool, input), null, `${tool} ${JSON.stringify(input)}`);
  }
});

test("AC-1796-1: WHEN a call creates or changes a file under .github/workflows/ THEN the guard blocks it, and reading one passes", () => {
  for (const [tool, input] of [["Write", { file_path: ".github/workflows/ci.yml" }], ["Edit", { file_path: `${CWD}/.github/workflows/deploy.yml` }],
    ["MultiEdit", { file_path: ".GitHub/Workflows/x.yml" }]]) {
    assert.match(check(tool, input) ?? "", /^blocked workflow-write:/, `${tool} ${JSON.stringify(input)}`);
  }
  for (const command of ["mkdir -p .github/workflows", "cp ci.yml .github/workflows/", "cat > .github/workflows/ci.yml <<'EOF'",
    "sed -i s/a/b/ .github/workflows/ci.yml", "git rm .github/workflows/ci.yml", "echo x | tee .github/workflows/ci.yml",
    "git checkout main -- .github/workflows"]) {
    assert.match(bash(command) ?? "", /^blocked workflow-write:/, command);
  }
  for (const command of ["cat .github/workflows/ci.yml", "ls .github/workflows 2>/dev/null", "git diff origin/main -- .github/workflows",
    "grep -rn secrets .github/workflows"]) {
    assert.equal(bash(command), null, command);
  }
  assert.equal(check("Read", { file_path: ".github/workflows/ci.yml" }), null);
  assert.equal(check("Write", { file_path: ".github/ISSUE_TEMPLATE/bug.md" }), null);
});

test("AC-1796-2: WHEN Codex sends a shell command as a list or an apply_patch THEN the guard reads it the same way", () => {
  assert.match(bash(["bash", "-lc", "cat .env.local"]) ?? "", /^blocked secret-read:/);
  assert.equal(bash(["bash", "-lc", "test -f .env.local"]), null);
  const patch = (path) => `*** Begin Patch\n*** Add File: ${path}\n+name: ci\n*** End Patch\n`;
  assert.match(check("apply_patch", { command: patch(".github/workflows/ci.yml") }) ?? "", /^blocked workflow-write:/);
  assert.match(check("apply_patch", { command: patch(".env.local") }) ?? "", /^blocked secret-read:/);
  assert.equal(check("apply_patch", { command: patch("src/app.ts") }), null);
});

const config = (path) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
const guardHooks = (path) => config(path).hooks.PreToolUse.flatMap(({ matcher, hooks }) => hooks.map((hook) => ({ matcher, ...hook })))
  .filter(({ command }) => command.includes(GUARD));

test("AC-1796-2: both tools run the guard on file tools and Bash: Claude Code by name, Codex on every tool", () => {
  const [claude] = guardHooks(".claude/settings.json");
  for (const tool of ["Bash", "Read", "Grep", "Edit", "MultiEdit", "Write", "NotebookEdit"]) assert.match(tool, new RegExp(`^(?:${claude.matcher})$`), tool);
  const [codex] = guardHooks(".codex/hooks.json");
  assert.equal(codex.matcher, "*");
  assert.ok(codex.commandWindows.includes(GUARD));
  for (const hook of [claude, codex]) assert.notEqual(hook.async, true);
});

test("AC-1796-2: each tool's hook command blocks a seeded call with exit 2 and lets a clean one through", unixOnly, () => {
  const root = fileURLToPath(ROOT);
  for (const path of [".claude/settings.json", ".codex/hooks.json"]) {
    const [{ command }] = guardHooks(path);
    const run = (input) => runHook("/bin/sh", ["-c", command], JSON.stringify(input), { cwd: root, env: safeEnv({ CLAUDE_PROJECT_DIR: root }) });
    const blocked = run({ tool_name: "Bash", tool_input: { command: "cat .env.local" } });
    assert.equal(blocked.status, 2, path);
    assert.match(blocked.stderr, /^blocked secret-read:/, path);
    const clean = run({ tool_name: "Read", tool_input: { file_path: "README.md" } });
    assert.deepEqual([clean.status, clean.stderr], [0, ""], path);
  }
});

// The fix round on PR #1806: the bypasses its security review found, and the kit's documented Clerk step.
test("AC-1796-1: WHEN a call names a whole token folder, or a glob in one THEN the guard blocks it", () => {
  for (const command of ["grep -r . ~/.ssh", "tar c ~/.ssh", "cat ~/.aws/*", "grep -r . ~/.aws", "cat ~/.config/gh/*",
    "tar czf /tmp/k.tgz $HOME/.gnupg", "cat /home/dev/.kube/*", "zip -r k.zip ~/.config/gcloud"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
  for (const path of [`${HOME}/.ssh`, `${HOME}/.aws/`, `${HOME}/.config/gh`, "~/.ssh", HOME, `${HOME}/.config`, "/"]) {
    assert.match(check("Grep", { pattern: "KEY", path, output_mode: "content" }) ?? "", /^blocked secret-read:/, `Grep ${path}`);
  }
  assert.match(check("Read", { file_path: `${HOME}/.ssh` }) ?? "", /^blocked secret-read:/);
  assert.match(verdict({ tool_name: "Grep", tool_input: { pattern: "KEY" } }, { home: HOME, cwd: HOME }) ?? "", /^blocked secret-read:/, "Grep in the home folder");
  assert.equal(check("Grep", { pattern: "KEY", path: CWD }), null);
  assert.equal(check("Grep", { pattern: "KEY" }), null, "Grep in the project folder");
});

test("AC-1796-1: WHEN a pipe hands a named .env or workflow file to xargs or a shell THEN the guard blocks it", () => {
  for (const command of ["ls .env | xargs cat", "find . -name .env | xargs cat", "find . -name '.env*' -print0 | xargs -0 -n 1 cat",
    "ls .env.local | sh", "ls .env && ls | xargs cat"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
  for (const command of ["ls .github/workflows | xargs sed -i s/a/b/", "find .github/workflows -name '*.yml' | xargs -I {} cp x {}",
    "ls .github/workflows | bash"]) {
    assert.match(bash(command) ?? "", /^blocked workflow-write:/, command);
  }
  for (const command of ["ls .github/workflows | xargs cat", "find . -name .env | xargs ls -la", "ls -la .env* | grep local"]) {
    assert.equal(bash(command), null, command);
  }
});

test("AC-1796-1: WHEN cp copies a .env file into a target folder THEN the guard blocks it", () => {
  for (const command of ["cp -t /tmp/x .env", "cp --target-directory=/tmp/x .env", "cp --target-directory /tmp/x .env.local", "cp -rt /tmp/x .env"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
});

test("AC-1796-1: WHEN git writes a workflow with --output or runs a pager command on one THEN the guard blocks it", () => {
  for (const command of ["git log -1 --format=%B --output=.github/workflows/evil.yml HEAD", "git diff --output=.github/workflows/x.yml",
    "git show --output .github/workflows/x.yml HEAD", "git grep -Ovim foo -- .github/workflows", "git grep --open-files-in-pager=vim foo .github/workflows"]) {
    assert.match(bash(command) ?? "", /^blocked workflow-write:/, command);
  }
  assert.equal(bash("git grep -n secrets -- .github/workflows"), null);
});

test("AC-1796-1: WHEN an agent runs the Clerk step that writes a .env file and prints no value THEN the guard lets it through", () => {
  for (const command of ["pnpm dlx clerk@latest env pull --instance dev --file .env.test.local", "pnpm dlx clerk@latest env pull --instance dev"]) {
    assert.equal(bash(command), null, command);
  }
  for (const command of ["pnpm dlx clerk@latest env pull --file .env.local > out.txt", "pnpm dlx clerk@latest env pull --file .env.local; cat .env.local",
    "pnpm dlx clerk@latest env pull --file .env.local --print"]) {
    assert.match(bash(command) ?? "", /^blocked secret-read:/, command);
  }
});

test("AC-1796-2: WHEN Codex sends an empty command list THEN the guard answers without throwing", () => {
  assert.equal(bash([]), null);
  assert.equal(bash(["bash"]), null);
});

test("AC-1796-2: WHEN the guard script is missing or the call can't be read THEN each tool's hook command fails closed with exit 2", unixOnly, () => {
  const empty = tmp("onrails-no-guard-");
  for (const path of [".claude/settings.json", ".codex/hooks.json"]) {
    const [{ command }] = guardHooks(path);
    const missing = runHook("/bin/sh", ["-c", command], JSON.stringify({ tool_name: "Read", tool_input: { file_path: "README.md" } }),
      { cwd: empty, env: safeEnv({ CLAUDE_PROJECT_DIR: empty }) });
    assert.equal(missing.status, 2, `${path}: no guard script`);
    assert.match(missing.stderr, /^blocked file-guard:/, path);
    const root = fileURLToPath(ROOT);
    const run = (input) => runHook("/bin/sh", ["-c", command], input, { cwd: root, env: safeEnv({ CLAUDE_PROJECT_DIR: root }) });
    assert.equal(run("not json").status, 2, `${path}: unreadable call`);
    assert.equal(run(JSON.stringify({ tool_name: "Bash", tool_input: { command: [] } })).status, 0, `${path}: an empty command list`);
  }
});
