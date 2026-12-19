// Tests for the PreToolUse guard (#842): a long-running Bash command that isn't started through the process registry is
// blocked, with the exact registry command to use, and an ordinary short command is never touched. The recognizer is
// the shell reader (procs-records.mjs) and classifier (procs-stop.mjs); the hook is `procs.mjs guard`, wired for Claude Code and Codex.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { isAbsolute, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { segments } from "../src/procs-records.mjs";
import { guardMessage, isLongProcess, longRunning, registryCommand } from "../src/procs-stop.mjs";
import { main } from "../src/procs.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT, fakeSys, repoFile } from "./procs-fake.mjs";

const REGISTRY = "node .agents/skills/ask/scripts/procs.mjs";
// The same script by its absolute path, which is what the guard prints after a `cd` (#844).
const ANCHORED = "node /work/repo/.agents/skills/ask/scripts/procs.mjs";

// The false negatives part 1 left for #843: a line continuation, a compound command's first word, wrappers, a version after the
// tool's name, and servers it did not know. Each is in BLOCKED below too.
const DEFERRED = [
  "pnpm \\\n  dev", "pnpm exec \\\n  vite preview", "pnpm \\\r\n dev", "pnpm check && \\\n  pnpm dev", "bash -c 'pnpm \\\n dev'", 'pnpm "d\\\nev"',
  "for i in 1 2; do vite preview; done", "if true; then pnpm dev; fi", "{ pnpm dev; }", "while true; do pnpm dev; done", "! pnpm dev", "if ! pnpm dev; then echo x; fi",
  "sudo pnpm dev", "sudo -u deploy pnpm dev", "nice -n 10 pnpm dev", "nice pnpm exec vite preview", "stdbuf -oL pnpm dev", "stdbuf -o L -e0 tail -f x.log",
  "ionice -c 3 pnpm dev", "sudo nice -n 5 stdbuf -oL pnpm dev", "/usr/bin/sudo -E pnpm dev",
  "npx vite@latest preview", "npx vite@5.4.0", "pnpm dlx vite@latest preview", "npx -y astro@latest dev", "npx --yes --package vite@latest vite preview",
  "expo start", "npx expo start --web", "pnpm exec expo start",
  "docker compose up", "docker compose -f dev.yml up --build", "docker-compose up", "docker compose --profile web up", "docker run -p 8080:80 nginx",
  "docker run --rm -it -p3000:3000 node:22 node server.js", "docker run --publish 8080:80 nginx", "docker run mytool &",
];

// What the guard must stop: a server, a preview, a watcher, a follower, or anything sent to the background.
const BLOCKED = [
  ...DEFERRED,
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
  "pnpm build:watch", "pnpm test:e2e:watch", "wrangler --env staging dev", "wrangler -c wrangler.json dev --port 8788", "pnpm exec wrangler pages dev dist --port 8788",
  // PR 850 round 1: a wrapper or compound word stripped from a backgrounded command never makes it a short one. Main blocked each of these.
  "while true; do sleep 1; done &", "until false; do echo hi; sleep 1; done &", "{ while true; do sleep 1; done; } &", "if true; then sleep 1000; fi &",
  "while true; do sleep 1; done > /dev/null 2>&1 &", "{ sleep 1; } &", "for i in 1 2 3; do sleep 1; done &",
  "sudo make test &", "sudo make &", "nice make test &", "doas make &", "ionice -c 3 make &", "stdbuf -oL make &", "sudo sleep 1000 &", "sudo cargo run &", "sudo go test ./... &",
  "sudo python3 app.py &", "nohup sudo make test &", "nohup sudo make > /tmp/x.log 2>&1 &", "sudo -u bob make &", "sudo nice -n 5 make &",
  "docker run -p 8080:80 nginx nginx -d", "docker run --rm -v /a:/b -e X=1 -p 8080:80 nginx", "docker run --name web --publish-all nginx", "docker run -it --network host -p3000:3000 node:22",
  `${"sudo ".repeat(13)}pnpm dev`, `${"sudo ".repeat(13)}make &`, `${"{ ".repeat(13)}sleep 1; ${"} ".repeat(13)}&`,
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
  // #844: a deploy script that ends by itself, whatever its suffix, and `dev` as the value of a wrangler flag or argument.
  "pnpm deploy:preview 12", "pnpm deploy:preview", "npm run deploy:preview", "pnpm --filter web deploy:preview 12", "pnpm run deploy:dev", "pnpm deploy:prod",
  "pnpm exec wrangler deploy --env dev", "wrangler deploy --env dev", "wrangler --env dev deploy", "wrangler versions upload --tag dev",
  "wrangler d1 execute dev --command 'select 1'", "wrangler secret put DEV", "wrangler pages deploy dist --branch dev",
  // the checks and commands the briefs and skills tell every builder to run
  "cd cli && npm run bundle && npm test", "npm run test:evals", "node evals/run.mjs --dry-run", "node .agents/skills/coordinate/scripts/pr-size.mjs --base origin/main",
  "gh api repos/o/r/pulls/1 --jq .head.sha", "gh pr checks 1 --watch", "gh run watch 1",
  // #843: the same shapes, for commands that end by themselves
  "pnpm \\\n  test", "pnpm exec \\\n  tsc --noEmit", "pnpm check && \\\n  pnpm build", "bash -c 'pnpm \\\n test'", "echo pnpm \\\n dev",
  "for f in a b; do echo $f; done", "if pnpm check; then echo ok; fi", "{ echo a; echo b; }", "while read l; do echo $l; done < notes.txt", "if [ -f x ]; then cat x; else echo no; fi",
  "sudo apt-get install -y graphviz", "sudo -u bob pnpm test", "nice -n 10 pnpm test", "stdbuf -oL pnpm build", "ionice -c 3 make test", "sudo systemctl status nginx",
  "npx vite@latest build", "npx create-vite@latest my-app", "pnpm dlx vite@latest build", "npx prettier@3.3.0 --check .", "npx --yes --package vite@latest vite build",
  "expo prebuild", "npx expo install expo-router", "pnpm exec expo export",
  "docker compose up -d", "docker compose up --detach --build", "docker compose -f ci.yml up --wait", "docker compose down", "docker compose build", "docker compose -f dev.yml ps",
  "docker run --rm node:22 node -p \"1+1\"", "docker run --rm postgres psql -p 5432 -h db", "docker run --rm ubuntu ls -p /", "docker run -v /a:/b -e X=1 --rm alpine echo -p",
  "docker compose up --abort-on-container-exit", "docker compose up --exit-code-from tests", "docker compose -f ci.yml up --build --abort-on-container-exit --exit-code-from=tests",
  "docker-compose up --abort-on-container-exit", "docker run -d --name x -p 80:80 nginx", "docker run -d --env-file .env -p 80:80 nginx",
  "docker-compose up -d", "docker run -d -p 8080:80 nginx", "docker run -itd node:22", "docker run --rm alpine echo hi", "docker build -t x .", "docker ps", "docker compose run --rm app pnpm test",
];

test("AC-842-1: WHEN a session starts a dev, preview, watch or serve command, or sends one to the background, THEN the guard recognises it", () => {
  for (const command of BLOCKED) assert.ok(longRunning(command), `should block: ${JSON.stringify(command)}`);
});

test("AC-842-1: WHEN the command is an ordinary short one, or only names a server in an argument, THEN the guard lets it run", () => {
  for (const command of ALLOWED) assert.equal(longRunning(command), null, `should allow: ${JSON.stringify(command)}`);
});

test("AC-843-9: WHEN a long-running command hides behind a continuation, a compound command's first word, a wrapper, a version suffix or a newer server THEN the guard blocks it, and says which command to run", () => {
  for (const command of DEFERRED) assert.ok(longRunning(command), `should block: ${JSON.stringify(command)}`);
  const say = (command) => guardMessage({ tool_name: "Bash", tool_input: { command } }, REGISTRY, ANCHORED);
  assert.ok(say("pnpm exec \\\n  vite preview --port 4211").includes(`-- pnpm exec vite preview --port 4211\n`));
  assert.ok(say("for i in 1 2; do vite preview; done").includes("-- vite preview\n"));
  assert.ok(say("sudo -u deploy nice -n 5 pnpm dev").includes("-- pnpm dev\n"));
  assert.match(say("npx vite@latest preview"), /`vite preview` is a long-running command/);
  assert.match(say("docker compose -f dev.yml up --build"), /`docker compose up` is a long-running command[\s\S]*-- docker compose -f dev\.yml up --build\n/);
  assert.equal(longRunning("docker run --rm alpine echo hi"), null, "a docker run that ends by itself is left alone");
  assert.ok(longRunning("docker run --rm alpine echo hi", { background: true }), "but not in the background");
});

test("AC-843-9: a closing word or a wrapper alone never blocks, and a timeout still limits a wrapped server", () => {
  // `{ sleep 1; } &` stood here (added by this PR) and expected a pass. The gate rule says a guard may catch more, never less, and main blocked it: it is in BLOCKED now.
  for (const command of ["}", "fi", "done", "esac", "then", "sudo", "nice", "sudo -u", "if", "timeout 60 sudo pnpm dev", "sudo timeout 60 pnpm dev &", "timeout 60 sudo make &"]) {
    assert.equal(longRunning(command), null, `should allow: ${JSON.stringify(command)}`);
  }
});

test("AC-843-9: a wrapper or a compound word in front of a backgrounded command, or of run_in_background, never lets through what the bare command would not", () => {
  const say = (command, background) => guardMessage({ tool_name: "Bash", tool_input: { command, run_in_background: background } }, REGISTRY, ANCHORED);
  for (const command of ["sudo pnpm check", "doas make", "nice -n 5 pnpm test", "if true; then pnpm check; fi", "while true; do sleep 1; done", "{ pnpm test; }", `${"sudo ".repeat(13)}pnpm check`]) {
    assert.ok(longRunning(command, { background: true }), `run_in_background should block: ${JSON.stringify(command)}`);
    assert.equal(longRunning(command), null, `in the foreground it still ends by itself: ${JSON.stringify(command)}`);
  }
  assert.equal(longRunning("timeout 60 sudo make", { background: true }), null, "a timeout still limits it");
  assert.ok(say("sudo -u bob make test &").includes("-- sudo -u bob make test\n"), "the line to run keeps the wrapper");
  assert.ok(say("nohup sudo FOO=1 make &").includes("-- sudo FOO=1 make\n"), "as on main: from the wrapper on, nohup dropped");
  assert.match(say("sudo make &"), /`sudo` is started in the background and isn't known to end by itself/);
  // The same words as a plain foreground command, a short command in a loop and a wrapped short one end by themselves and are never blocked.
  for (const command of ["sudo make test", "while read l; do echo $l; done < f", "if [ -f x ]; then sleep 1; fi", `${"sudo ".repeat(13)}make`]) assert.equal(longRunning(command), null, command);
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
  const say = (command, background) => guardMessage({ tool_name: "Bash", tool_input: { command, run_in_background: background } }, REGISTRY, ANCHORED);
  const plain = say("pnpm exec vite preview --port 4211");
  assert.match(plain, /^Blocked, and nothing ran: `vite preview` is a long-running command\./);
  assert.ok(plain.includes(`  ${REGISTRY} start --why "<why you need it>" --until "<when it stops>" --for 120 -- pnpm exec vite preview --port 4211\n`), plain);
  assert.ok(plain.includes(`stop it: ${REGISTRY} stop <id>`));
  assert.match(plain, /timeout 300 <command>/);
  // #844 corrected this assertion, added by this PR: it pinned the relative script path after a `cd`, which node can't find from
  // apps/web. The line now names the script by its absolute path (a correction of this PR's own test, not a weakening).
  assert.ok(say("cd apps/web && PORT=4000 nohup pnpm dev > /tmp/x.log 2>&1 &").includes(`cd apps/web && ${ANCHORED} start --why "<why you need it>" --until "<when it stops>" --for 120 -- env PORT=4000 pnpm dev\n`));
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
    assert.equal(groups.length, 3);
    assert.equal(groups[0].matcher, "Bash");
    assert.match(groups[0].hooks[0].command, /\.agents\/skills\/ask\/scripts\/procs\.mjs" guard$/);
    // #1350 adds exactly one group after it: the spawn guard, which sees every tool.
    assert.equal(groups[1].matcher, "*");
    assert.equal(groups[1].hooks.length, 1);
    assert.match(groups[1].hooks[0].command, /\.agents\/skills\/coordinate\/scripts\/spawn-guard\.mjs/);
    // #1796 adds one more, last: the file guard.
    assert.equal(groups[2].hooks.length, 1);
    assert.match(groups[2].hooks[0].command, /\.agents\/skills\/ask\/scripts\/file-guard\.mjs/);
  }
  assert.equal(codex[0].hooks[0].commandWindows, "node .agents/skills/ask/scripts/procs.mjs guard");
  assert.ok(codex[0].hooks[0].timeout <= 10, "a hook that runs before every call is quick");
  assert.ok(JSON.parse(repoFile(".claude/settings.json")).hooks.SessionEnd.length >= 2, "the existing hooks are still there");
});

test("AC-842-1: rule 15 leads to the process instructions, which name the guard and the worktree sweep with both automation branches", () => {
  assert.match(repoFile("AGENTS.md"), /^15\. .*\.agents\/skills\/ask\/references\/agent-rules\.md#processes-and-machine-budget\)/m);
  const section = repoFile(".agents/skills/ask/references/agent-rules.md")
    .split("\n## Processes and machine budget\n")[1]?.split("\n## ")[0];
  assert.ok(section, "the linked process section exists");
  const rule = section.split("\n").filter((l) => /procs\.mjs guard|stop worktrees/.test(l));
  assert.equal(rule.length, 2);
  assert.ok(rule.every((l) => l.startsWith("- ")), "both are steps in the linked process section");
  assert.match(rule[1], /On Full, add `--yes`\. Below Full, ask the person first\./);
  const ask = repoFile(".agents/skills/ask/references/resources.md"); // #2678: the ladder moved here; ask's trigger loads it
  assert.match(ask, /`procs\.mjs stop worktrees --in <folder>`.*On Full, add `--yes`; below Full, the command lists first and stops nothing until the person says yes\. A hook \(`procs\.mjs guard`\)/);
});

test("AC-842-1: the line the guard prints after a cd runs in a temp project: it is found from that folder, and the server it starts is recorded and stopped", (t) => {
  if (process.platform === "win32") return t.skip("a POSIX shell runs the printed line");
  const root = tmp("procs-guard-cd-"), home = tmp("procs-guard-cd-home-");
  mkdirSync(join(root, "apps", "web"), { recursive: true });
  writeFileSync(join(root, "apps", "web", "server.mjs"), "setInterval(() => {}, 1000);\n");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, ONRAILS_THREAD: "guard-cd", CLAUDE_CODE_SESSION_ID: "guard-cd-session" };
  // suspicious-code-allow dynamic-exec: a test runs one of its own fixed command lines through sh https://github.com/jsmigendevelopment/onRails/issues/838
  const sh = (line) => spawnSync("sh", ["-c", line], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
  const hook = spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: root, env, encoding: "utf8", timeout: 30_000,
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "cd apps/web && node server.mjs" } }) });
  assert.equal(hook.status, 2, hook.stderr);
  const run = /^ {2}(cd apps\/web && node \S*procs\.mjs start .*-- node server\.mjs)$/m.exec(hook.stderr)?.[1];
  const stop = /stop it: (node \S*procs\.mjs stop) <id>$/m.exec(hook.stderr)?.[1];
  assert.ok(run && stop, hook.stderr);
  assert.ok(isAbsolute(run.split(" ")[4]) && !run.includes(" .agents/"), `the script is named by its absolute path: ${run}`);
  assert.notEqual(sh("cd apps/web && node .agents/skills/ask/scripts/procs.mjs list").status, 0, "the relative path the guard used to print is not found from apps/web");
  const started = sh(run);
  assert.equal(started.status, 0, started.stdout + started.stderr);
  const [id, pid] = [/^(p[0-9a-f]{4}) · pid (\d+)/.exec(started.stdout)?.[1], Number(/ · pid (\d+)/.exec(started.stdout)?.[1])];
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    assert.ok(id && alive(), started.stdout);
    const stopped = sh(`cd apps/web && ${stop} ${id}`);
    assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    assert.match(stopped.stdout, /Stopped p[0-9a-f]{4}/);
  } finally {
    if (alive()) process.kill(pid, "SIGKILL"); // never leave it behind, even when an assertion fails
  }
});

test("AC-842-1: the guard exits 0 on any error of its own, a deleted working folder included, and still exits 2 for a call it blocks", (t) => {
  if (process.platform === "win32") return t.skip("Windows can't remove a folder a process is in");
  const parent = tmp("procs-guard-gone-"), home = tmp("procs-guard-gone-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: "pnpm dev" } });
  // The shell enters a folder, removes it and runs the hook from there: process.cwd() throws before the hook reads anything.
  const gone = join(parent, "gone");
  mkdirSync(gone);
  const hook = spawnSync("sh", ["-c", 'cd "$1" && rmdir "$1" && exec "$2" "$3" guard', "sh", gone, process.execPath, SCRIPT], { cwd: parent, env, encoding: "utf8", input, timeout: 30_000 });
  assert.equal(hook.status, 0, hook.stderr);
  assert.equal(hook.stdout, "");
  assert.match(hook.stderr, /^procs\.mjs guard: /, "the error is said on stderr, which an exit 0 hook may do");
  assert.equal(spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: parent, env, encoding: "utf8", input, timeout: 30_000 }).status, 2);
});

test("AC-842-1: the shell reader takes linear time: 100,000 `x<<` words, glued, spaced or before a newline, are read in well under a second", () => {
  const inputs = ["x<<".repeat(100_000), "x<< ".repeat(100_000), `${"x<< ".repeat(100_000)}\n${"y\n".repeat(100_000)}`, 'x<<"'.repeat(100_000), "x>>".repeat(100_000),
    `cat ${"<<x ".repeat(100_000)}\n${"y\n".repeat(100_000)}`];
  for (const text of inputs) {
    const started = performance.now();
    segments(text);
    longRunning(text);
    const ms = performance.now() - started;
    assert.ok(ms < 1000, `${Math.round(ms)} ms for ${text.length} characters of ${JSON.stringify(text.slice(0, 12))}`);
  }
});

test("AC-842-1: the sweep's reader takes a running process for a server or watcher only when the guard would block it typed", () => {
  const servers = ["node /x/node_modules/.bin/vite preview --port 4211", "node /x/node_modules/vite/bin/vite.js", "node /usr/lib/node_modules/pnpm/bin/pnpm.cjs dev",
    "node /usr/lib/node_modules/npm/bin/npm-cli.js run dev", "sh -c vite preview", "/bin/sh -c pnpm dev --port 3000", "python3 -m http.server 8000", "workerd serve --binary",
    "node /x/wrangler/bin/wrangler.js dev", "tail -f x.log", "node --watch server.js", "esbuild --serve=8000", "npm run dev"];
  const others = ["-bash", "bash", "/bin/zsh -l", "vim notes.md", "node /usr/lib/node_modules/typescript/lib/tsserver.js", "/usr/share/code/code --type=extensionHost",
    "sleep 100000", "node x", "node /x/vite.js build", "sh -c pnpm test", "git status", "esbuild --service=0.25.0 --ping", "", undefined];
  for (const args of servers) assert.ok(isLongProcess(args), `should be a server: ${args}`);
  for (const args of others) assert.equal(isLongProcess(args), false, `should not be: ${args}`);
});
