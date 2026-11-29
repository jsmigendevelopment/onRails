// Tests for the PreToolUse guard (#842): a long-running Bash command that isn't started through the process registry is
// blocked, with the exact registry command to use, and an ordinary short command is never touched. The recognizer is
// the shell reader (procs-records.mjs) and classifier (procs-stop.mjs); the hook is `procs.mjs guard`, wired for Claude Code and Codex.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { segments } from "../src/procs-records.mjs";
import { guardMessage, longRunning, registryCommand } from "../src/procs-stop.mjs";
import { main } from "../src/procs.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT, fakeSys, repoFile } from "./procs-fake.mjs";

const REGISTRY = "node .agents/skills/ask/scripts/procs.mjs";

// What the guard must stop: a server, a preview, a watcher, a follower, or anything sent to the background.
const BLOCKED = [
  "pnpm exec vite preview --port 4211", "pnpm dev", "npm run dev", "npm start", "yarn dev", "bun run dev", "pnpm run dev:web", "pnpm storybook",
  "pnpm --filter web dev", "pnpm -C apps/web run preview -- --port 4217", "npm run test:watch", "npm exec -- vite preview", "deno task dev",
  "npx vite", "./node_modules/.bin/vite preview", "vite --port 4211", "npx astro dev", "astro preview --host", "next dev -p 3001", "nuxt dev",
  "pnpm exec wrangler dev", "wrangler pages dev dist", "npx wrangler dev --port 8787", "remix dev", "storybook dev -p 6006",
  "python3 -m http.server 8000", "python -m http.server", "php -S localhost:8000", "npx serve dist", "npx http-server -p 8080", "serve -s build",
  "tail -f logs/app.log", "tail -F x.log", "tail -fn 50 x.log", "watch -n 5 ls",
  "tsc --watch", "tsc -w", "vitest --watch", "vitest watch", "jest --watchAll", "node --watch server.js", "tsx watch src/index.ts", "nodemon app.js",
  "webpack serve", "webpack --watch", "esbuild src/app.ts --serve=8000", "bun --hot server.ts",
  "node scripts/dev.ts", "tsx perf/serve-static.ts", "node server.mjs", "pnpm exec playwright show-report", "pnpm exec playwright test --ui",
  "cd apps/web && pnpm dev", "pnpm install && pnpm dev", "FOO=1 pnpm dev", "env PORT=4000 pnpm dev", "nohup pnpm dev", "time pnpm dev",
  "bash -c 'pnpm dev'", 'sh -lc "cd x && pnpm dev"', "pnpm build\npnpm dev", "pnpm check; pnpm preview",
  "pnpm exec vite preview --port 4211 &", "nohup pnpm exec vite preview > /tmp/vite.log 2>&1 &", "(pnpm dev &)", "pnpm dev & sleep 3 && curl localhost:5173",
  "pnpm dev >/tmp/x.log 2>&1 &", "./run-server.sh &", "mytool --listen 8080 &", "setsid mytool --listen 8080 &",
];

// What it must leave alone: everything that ends by itself, words that only appear in arguments, and the registry itself.
const ALLOWED = [
  "pnpm check", "pnpm test", "pnpm lint", "pnpm typecheck", "pnpm build", "pnpm install --frozen-lockfile --ignore-scripts", "npm ci", "npm test",
  "pnpm test:e2e", "pnpm check:lowmem", "pnpm deploy:test", "pnpm exec playwright install chromium", "pnpm exec playwright test", "pnpm exec tsc -p .",
  "node --test test/*.test.mjs", "node scripts/sync-skills.mjs --check", "node scripts/dev-check.mjs", "node -e 'console.log(1)'", "python3 -m pytest", "python3 script.py",
  "git status", "git push -u origin feat/842-x", "git log --oneline | head", "gh api repos/o/r/issues/1", "ls -la", "cat package.json", "sleep 5", "make test",
  "grep -rn 'pnpm dev' docs", "rg 'vite preview' .", "echo 'run pnpm dev'", "git commit -m 'document pnpm dev'", "echo \"pnpm dev &\"", "printf 'vite preview &' > notes.txt",
  "curl -s http://localhost:4211/ | head", "tail -n 20 x.log", "tail x.log", "vite build", "astro build", "next build", "wrangler deploy", "wrangler --version",
  "vitest run", "vitest run --watch=false", "jest -w 2", "prettier -w .", "tsc --noEmit", "node --watch=false x.js", "pnpm check 2>&1 | tail -20", "pnpm test > out.log 2>&1",
  "# pnpm dev\npnpm check", "cat <<'EOF'\npnpm dev\nvite preview &\nEOF", "git commit -m \"$(cat <<'EOF'\nfix: stop pnpm dev leaks\nEOF\n)\"", "cat <<-EOT > notes.md\n\tpnpm dev\n\tEOT",
  `${REGISTRY} start --why a --until b -- pnpm dev`, `${REGISTRY} start --why a --until b -- pnpm exec vite preview &`, `${REGISTRY} stop p1234`, `${REGISTRY} list --mine`,
  "timeout 60 pnpm dev", "timeout -s KILL 30 pnpm exec vite preview &", "sleep 2 &", "pnpm build & pnpm lint & wait", "pnpm test &", "git fetch origin main &",
  "", "   ",
];

test("AC-842-1: WHEN a session starts a dev, preview, watch or serve command, or sends one to the background, THEN the guard recognises it", () => {
  for (const command of BLOCKED) assert.ok(longRunning(command), `should block: ${JSON.stringify(command)}`);
});

test("AC-842-1: WHEN the command is an ordinary short one, or only names a server in an argument, THEN the guard lets it run", () => {
  for (const command of ALLOWED) assert.equal(longRunning(command), null, `should allow: ${JSON.stringify(command)}`);
});

test("AC-842-1: WHEN a timeout of more than an hour, or none, limits the server THEN it is still blocked", () => {
  for (const command of ["timeout 7200 pnpm dev", "timeout 99999 pnpm dev &", "timeout pnpm dev"]) assert.ok(longRunning(command), command);
});

test("AC-842-1: run_in_background blocks what isn't known to end by itself, and nothing else", () => {
  for (const command of ["./start-it.sh", "mytool --listen 8080", "pnpm dev", "pnpm exec vite preview"]) assert.ok(longRunning(command, { background: true }), command);
  for (const command of ["pnpm check", "cd cli && npm test", "sleep 30 && gh api repos/o/r/pulls/1", "node scripts/foo.mjs --check", "git fetch origin main", `${REGISTRY} list`]) {
    assert.equal(longRunning(command, { background: true }), null, command);
  }
  assert.equal(longRunning("./start-it.sh"), null, "in the foreground an unknown command is not this guard's to judge");
});

test("AC-842-1: the message names the exact registry command, with the cd, env words and quoting the original had", () => {
  const say = (command, background) => guardMessage({ tool_name: "Bash", tool_input: { command, run_in_background: background } }, REGISTRY);
  const plain = say("pnpm exec vite preview --port 4211");
  assert.match(plain, /^Blocked, and nothing ran: `vite preview` is a long-running command\./);
  assert.ok(plain.includes(`  ${REGISTRY} start --why "<why you need it>" --until "<when it stops>" --for 120 -- pnpm exec vite preview --port 4211\n`), plain);
  assert.ok(plain.includes(`stop it: ${REGISTRY} stop <id>`));
  assert.match(plain, /timeout 300 <command>/);
  assert.ok(say("cd apps/web && PORT=4000 nohup pnpm dev > /tmp/x.log 2>&1 &").includes(`cd apps/web && ${REGISTRY} start --why "<why you need it>" --until "<when it stops>" --for 120 -- env PORT=4000 pnpm dev\n`));
  assert.ok(say("python3 -m http.server 8000 --directory 'my dir'").includes("-- python3 -m http.server 8000 --directory 'my dir'\n"));
  assert.match(say("./start-it.sh", true), /`start-it\.sh` is started in the background and isn't known to end by itself/);
  assert.equal(registryCommand(longRunning("pnpm dev"), REGISTRY), `${REGISTRY} start --why "<why you need it>" --until "<when it stops>" --for 120 -- pnpm dev`);
});

test("AC-842-1: the shell reader splits quotes, operators, redirects and heredocs the way a shell does", () => {
  const words = (text) => segments(text).map((s) => [...s.words, s.op]);
  assert.deepEqual(words("a 'b c' \"d e\" f\\ g"), [["a", "b c", "d e", "f g", "\n"]]);
  assert.deepEqual(words("a && b || c; d | e & f"), [["a", "&&"], ["b", "||"], ["c", ";"], ["d", "|"], ["e", "&"], ["f", "\n"]]);
  assert.deepEqual(words("a 2>&1 &"), [["a", "2>&1", "&"]]);
  assert.deepEqual(words("a &> log"), [["a", "&>", "log", "\n"]]);
  assert.deepEqual(words("cat <<EOF\nx && y\nEOF\nb"), [["cat", "\n"], ["b", "\n"]]);
  assert.deepEqual(words("a # note && b\nc"), [["a", "\n"], ["c", "\n"]]);
  assert.deepEqual(words("echo \"a && b\" 'c; d'"), [["echo", "a && b", "c; d", "\n"]]);
});

test("AC-842-1: WHEN Claude Code or Codex sends a tool call THEN `procs.mjs guard` blocks with exit 2 and the reason on stderr, and signals nothing", async () => {
  const call = (input, tool_name = "Bash") => JSON.stringify({ tool_name, tool_input: input, session_id: "s-1" });
  const guard = async (stdin) => {
    const sys = fakeSys({ stdin });
    const err = [];
    const code = await main(["guard"], { sys, log: () => assert.fail("a hook prints nothing on stdout"), err: (m) => err.push(m) });
    assert.deepEqual(sys.calls, [], "the guard never starts or signals a process");
    return { code, err: err.join("\n") };
  };
  const blocked = await guard(call({ command: "pnpm exec vite preview --port 4211" }));
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /Blocked, and nothing ran.*procs\.mjs start --why/s);
  assert.equal((await guard(call({ command: ["bash", "-lc", "pnpm dev"] }))).code, 2, "Codex sends the command as a list");
  assert.equal((await guard(call({ command: "./serve-it.sh", run_in_background: true }))).code, 2);
  for (const ok of [call({ command: "pnpm check" }), call({ command: "pnpm check", run_in_background: true }), call({ command: "pnpm dev" }, "Read"), call({ file_path: "x" }), call({}), "{}", "", "not json", "null", "[]"]) {
    assert.deepEqual(await guard(ok), { code: 0, err: "" }, ok);
  }
});

test("AC-842-1: the real script, as the hook runs it: exit 2 and stderr for a bare vite preview, exit 0 and silence for pnpm test", () => {
  const home = tmp("procs-guard-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const hook = (command) => spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: home, env, encoding: "utf8", input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), timeout: 30_000 });
  const blocked = hook("pnpm exec vite preview --port 4211");
  assert.equal(blocked.status, 2, blocked.stderr);
  assert.equal(blocked.stdout, "");
  assert.match(blocked.stderr, /-- pnpm exec vite preview --port 4211/);
  const ok = hook("pnpm test");
  assert.deepEqual([ok.status, ok.stdout, ok.stderr], [0, "", ""]);
});

test("AC-842-1: both tools run the guard before every Bash call, from the same script", () => {
  const claude = JSON.parse(repoFile(".claude/settings.json")).hooks.PreToolUse;
  const codex = JSON.parse(repoFile(".codex/hooks.json")).hooks.PreToolUse;
  for (const groups of [claude, codex]) {
    assert.equal(groups.length, 1);
    assert.equal(groups[0].matcher, "Bash");
    assert.match(groups[0].hooks[0].command, /\.agents\/skills\/ask\/scripts\/procs\.mjs" guard$/);
  }
  assert.equal(codex[0].hooks[0].commandWindows, "node .agents/skills/ask/scripts/procs.mjs guard");
  assert.ok(codex[0].hooks[0].timeout <= 10, "a hook that runs before every call is quick");
  assert.ok(JSON.parse(repoFile(".claude/settings.json")).hooks.SessionEnd.length >= 2, "the existing hooks are still there");
});

test("AC-842-1: the rule and the ask skill name the guard and the worktree sweep, each with its Full and below-Full step", () => {
  const rule = repoFile("AGENTS.md").split("\n").filter((l) => /procs\.mjs guard|stop worktrees/.test(l));
  assert.equal(rule.length, 2);
  assert.ok(rule.every((l) => l.startsWith("    - ")), "both are steps under rule 15");
  assert.match(rule[1], /On Full, add `--yes`\. Below Full, ask the person first\./);
  const ask = repoFile(".agents/skills/ask/SKILL.md");
  assert.match(ask, /`procs\.mjs stop worktrees --in <folder>`.*On Full, add `--yes`; below Full, the command lists first and stops nothing until the person says yes\. A hook \(`procs\.mjs guard`\)/);
});
