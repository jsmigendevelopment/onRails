// Tests for #1850: the rule-15 guard (procs.mjs guard) reads `env`'s own flags that take a value, and catches a `node` watcher or
// server however its watch mode is switched on: `NODE_OPTIONS`, `--watch-path`, and `node --run <script>` judged like `npm run <script>`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { guardMessage, longRunning } from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REGISTRY = "node .agents/skills/ask/scripts/procs.mjs";
const verdict = (command, background = false) => longRunning(command, { background });
const pick = (found) => found && { kind: found.kind, name: found.name };

// The real hook, as Claude Code runs it: the tool call on stdin, from the repo.
function hook(command, background = false) {
  const home = tmp("procs-node-watch-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command, run_in_background: background } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

// Each env form, with the command it runs in place of <c>. The value forms (-u FOO, -C /tmp, -S '...') are the ones main misread.
const ENV_FORMS = [
  "env -u FOO <c>", "env --unset FOO <c>", "env --unset=FOO <c>", "env -uFOO <c>", "env -iu FOO <c>", "env -i -u FOO <c>",
  "env -C /tmp <c>", "env --chdir /tmp <c>", "env -C/tmp <c>", "env -iC /tmp <c>", "env --ch /tmp <c>", "env --uns FOO <c>",
  "env -S '<c>'", "env --split-string '<c>'", "env '--split-string=<c>'", "env -vS '<c>'", "env -S '-u FOO <c>'", "env -S '-C /tmp <c>'",
  "env -u FOO -C /tmp -S '<c>'", "/usr/bin/env -u FOO <c>", "env -a name <c>", "env -P /usr/bin <c>", "env -u FOO BAR=1 <c>", "env -S 'BAR=1 <c>'",
  "nohup env -u FOO <c>", "sudo env -C /tmp <c>", "bash -c 'env -u FOO <c>'",
];
const LONG = ["node --watch app.js", "pnpm dev", "tsc --watch", "node server.mjs", "npx vite preview"];
const SHORT = ["pnpm test", "git status", "node scripts/check.mjs"];
const wrap = (form, command) => form.replace("<c>", command);

test("AC-1850-1: WHEN the guard sees `env -u FOO node --watch app.js`, `env -C /tmp node --watch app.js` or `env -S 'node --watch app.js'` THEN it blocks it as `node --watch`", () => {
  for (const command of ["env -u FOO node --watch app.js", "env -C /tmp node --watch app.js", "env -S 'node --watch app.js'"]) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --watch" }, command);
    const ran = hook(command);
    assert.equal(ran.status, 2, command);
    assert.match(ran.stderr, /`node --watch` is a long-running command/, command);
  }
});

test("AC-1850-2: WHEN the guard sees `NODE_OPTIONS=--watch node app.js` or `node --watch-path=src app.js` THEN it classifies the command as a watcher", () => {
  for (const command of ["NODE_OPTIONS=--watch node app.js", "node --watch-path=src app.js", "node --watch-path src app.js"]) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.equal(hook(command).status, 2, command);
  }
});

test("AC-1850-3: WHEN the guard sees `node --run dev` THEN it blocks it like `npm run dev`, and `node --run build` stays allowed", () => {
  assert.equal(verdict("npm run dev")?.kind, "long");
  assert.deepEqual(pick(verdict("node --run dev")), { kind: "long", name: "node --run dev" });
  assert.equal(hook("node --run dev").status, 2);
  for (const background of [false, true]) {
    assert.equal(verdict("npm run build", background), null);
    assert.equal(verdict("node --run build", background), null, `background: ${background}`);
  }
  const build = hook("node --run build");
  assert.deepEqual([build.status, build.stderr], [0, ""]);
});

test("#1850 threat 1: env's value flags, short, long, joined, abbreviated or split by -S, never hide a server or a watcher", () => {
  for (const form of ENV_FORMS) {
    for (const command of LONG) {
      const want = pick(verdict(command)), hidden = wrap(form, command);
      assert.equal(want.kind, "long", command);
      assert.deepEqual(pick(verdict(hidden)), want, hidden);
      assert.deepEqual(pick(verdict(`${hidden} &`)), want, `${hidden} &`);
    }
  }
  // GNU env -S takes `\_` as a space between words.
  assert.deepEqual(pick(verdict("env -S 'node\\_--watch\\_app.js'")), { kind: "long", name: "node --watch" });
  for (const command of ["env -u FOO node --watch app.js &", "env --chdir /tmp pnpm dev", "env -S 'pnpm dev' &"]) assert.equal(hook(command).status, 2, command);
});

test("#1850 threat 1: a command env runs that ends by itself is still left alone in the foreground, and keeps main's verdict in the background", () => {
  for (const form of ENV_FORMS) {
    for (const command of SHORT) assert.equal(verdict(wrap(form, command)), null, wrap(form, command));
  }
  // Main read the value as the command, which isn't known to end, and blocked these in the background. The guard catches more, never less.
  for (const command of ["env -u FOO pnpm test", "env -C /tmp git status", "env -S 'pnpm test'"]) assert.ok(verdict(command, true), command);
  // The joined forms main already read stay allowed, as on main.
  for (const command of ["env --unset=FOO pnpm test", "env --chdir=/tmp git status", "env -i PATH=/usr/bin pnpm check"]) assert.equal(verdict(command, true), null, command);
});

test("#1850 threat 2: watch mode switched on by NODE_OPTIONS or --watch-path is a watcher, however it is spelled", () => {
  const watchers = [
    "NODE_OPTIONS=--watch node app.js", "NODE_OPTIONS='--max-old-space-size=4096 --watch' node app.js", "NODE_OPTIONS=--watch-path=src node app.js",
    "NODE_OPTIONS='--watch-path src' node app.js", "NODE_OPTIONS='\"--watch\"' node app.js", "NODE_OPTIONS=--watch=true node app.js",
    "env NODE_OPTIONS=--watch node app.js", "env -u FOO NODE_OPTIONS=--watch node app.js", "env -S 'NODE_OPTIONS=--watch node app.js'",
    "NODE_OPTIONS=--watch pnpm build", "NODE_OPTIONS=--watch npx tsx app.ts", "NODE_OPTIONS=--watch bash -c 'node app.js'", "bash -c 'NODE_OPTIONS=--watch node app.js'",
    "export NODE_OPTIONS=--watch; node app.js", "export NODE_OPTIONS=--watch && node app.js", "NODE_OPTIONS=--watch; node app.js", "declare -x NODE_OPTIONS=--watch; node app.js",
    "node_options=--watch node app.js", "NODE_OPTIONS=--watch node .agents/skills/ask/scripts/procs.mjs list",
    "node --watch-path=src app.js", "node --watch-path src app.js", "node --watch_path=src app.js", "node --no-warnings --watch-path=src app.js",
    "nohup node --watch-path=src app.js", "pnpm exec node --watch-path=src app.js",
  ];
  for (const command of watchers) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.equal(verdict(`${command} &`)?.kind, "long", `${command} &`);
  }
  // The kit's own procs.mjs takes the registry shortcut only through the real hook; watch mode would keep even it running.
  for (const command of ["NODE_OPTIONS=--watch node app.js", "export NODE_OPTIONS=--watch; node app.js", "node --watch_path=src app.js",
    "NODE_OPTIONS=--watch node .agents/skills/ask/scripts/procs.mjs list"]) {
    assert.equal(hook(command).status, 2, command);
  }
  const named = verdict("NODE_OPTIONS=--watch node app.js");
  assert.match(guardMessage({ tool_name: "Bash", tool_input: { command: "NODE_OPTIONS=--watch node app.js" } }, REGISTRY), /-- env NODE_OPTIONS=--watch node app\.js\n/);
  assert.equal(named.name, "NODE_OPTIONS=--watch node");
});

test("#1850 threat 2: NODE_OPTIONS without a watch flag, and node flags that only tune watch mode, stay as they were", () => {
  for (const command of [
    "NODE_OPTIONS=--max-old-space-size=4096 node x.js", "NODE_OPTIONS=--no-warnings node scripts/check.mjs", "NODE_OPTIONS=--watch-preserve-output node x.js",
    "node --watch-preserve-output x.js", "node --watch=false x.js", "NODE_OPTIONS=--max-old-space-size=4096 pnpm test", "export NODE_OPTIONS=--no-warnings; node x.js",
    "echo NODE_OPTIONS=--watch", "git commit -m 'NODE_OPTIONS=--watch node app.js'",
  ]) {
    assert.equal(verdict(command), null, command);
  }
});

test("#1850 threat 3: `node --run <script>` is judged like `npm run <script>`", () => {
  for (const script of ["dev", "start", "preview", "serve", "dev:web", "storybook", "test:watch"]) {
    assert.equal(verdict(`npm run ${script}`)?.kind, "long", script);
    for (const command of [`node --run ${script}`, `node --run=${script}`, `node --no-warnings --run ${script}`, `node --env-file app.vars --run ${script}`,
      `node --run ${script} -- --port 4000`, `env -u FOO node --run ${script}`, `npx node --run ${script}`, `bash -c 'node --run ${script}'`]) {
      assert.equal(verdict(command)?.kind, "long", command);
    }
  }
  for (const script of ["build", "test", "lint", "typecheck", "check", "deploy:preview", "test:e2e"]) {
    assert.equal(verdict(`npm run ${script}`, true), null, script);
    for (const command of [`node --run ${script}`, `node --run=${script}`]) {
      assert.equal(verdict(command), null, command);
      assert.equal(verdict(command, true), null, `${command} in the background`);
    }
  }
  // A script it can't place is unknown, as `npm run` makes it: allowed in the foreground, blocked in the background.
  assert.equal(verdict("node --run custom"), null);
  assert.equal(verdict("node --run custom", true)?.kind, "unknown");
  // --run as an argument of the script node runs is the script's, not node's.
  for (const command of ["node app.js --run dev", "node scripts/x.mjs -- --run dev", `${REGISTRY} start --why a --until b -- node --run dev`]) assert.equal(verdict(command), null, command);
});

test("#1850: every new block prints a `procs.mjs start` line that passes the guard when fed back", () => {
  for (const command of ["env -u FOO node --watch app.js", "env -C /tmp pnpm dev", "env -S 'node --watch app.js'", "NODE_OPTIONS=--watch node app.js",
    "export NODE_OPTIONS=--watch; node app.js", "node --watch-path=src app.js", "node --run dev", "env -u FOO node --run start"]) {
    const first = hook(command);
    assert.equal(first.status, 2, command);
    const line = first.stderr.split("\n").find((l) => l.includes(" start --why ")).trim().replace("<why you need it>", "a").replace("<when it stops>", "b");
    const again = hook(line);
    assert.deepEqual([again.status, again.stderr], [0, ""], line);
  }
});
