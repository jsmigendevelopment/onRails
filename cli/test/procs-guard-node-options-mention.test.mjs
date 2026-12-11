// Tests for #1858: a NODE_OPTIONS mention that can't set the variable no longer makes every later part a watcher. That is a
// plain argument of git or grep (and egrep, fgrep, rg), which run as child processes, and the name `env -u` removes for its command.
// Everything else #1850's four test files block stays blocked: eval, source, shells, setters, expansions and wrappers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { longRunning } from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const verdict = (command, background = false) => longRunning(command, { background });

// The real hook, as Claude Code runs it: the tool call on stdin, from the repo.
function hook(command) {
  const home = tmp("procs-node-options-mention-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

const allowed = (commands) => {
  for (const command of commands) {
    assert.equal(verdict(command), null, command);
    assert.deepEqual([hook(command).status, hook(command).stderr], [0, ""], command);
  }
};

const blocked = (commands) => {
  for (const command of commands) {
    assert.match(verdict(command)?.name ?? "", /^NODE_OPTIONS=/, command);
    assert.equal(verdict(command).kind, "long", command);
    assert.ok(verdict(command, true), `${command} in the background`);
  }
};

test("AC-1858-1: WHEN the guard sees a commit message or a grep pattern that names NODE_OPTIONS THEN it allows what follows", () => {
  allowed(["git commit -m 'fix NODE_OPTIONS' && git push", "grep -rn NODE_OPTIONS docs; pnpm test"]);
  // The same mention, spelled other ways, in the same tools.
  allowed(["git commit -m \"fix NODE_OPTIONS=--watch\" && git push", "rg -n 'NODE_OPTIONS' cli; pnpm test", "/usr/bin/grep -c node_options f; node x.js"]);
});

test("AC-1858-2: WHEN the guard sees env -u NODE_OPTIONS THEN it allows what follows", () => {
  allowed(["env -u NODE_OPTIONS node x.js; pnpm test"]);
  allowed(["env --unset=NODE_OPTIONS node x.js; pnpm test", "env -uNODE_OPTIONS node x.js && node y.js", "env -i -u NODE_OPTIONS node x.js; pnpm build"]);
});

test("#1858 threats 2 and 3: eval, setters and unread text that name NODE_OPTIONS still taint every later part", () => {
  blocked(["eval \"$(fnm env)\" && pnpm test", "eval \"echo NODE_OPTIONS\"; node app.js", "export NODE_OPTIONS=--watch; node app.js"]);
  assert.equal(hook("eval \"$(fnm env)\" && pnpm test").status, 2);
});

test("#1858 self-attack: a mention in git or grep that could still set or reach NODE_OPTIONS taints every later part", () => {
  blocked([
    // An expansion in the argument assigns in the shell itself.
    "grep \"${NODE_OPTIONS:=--watch}\" f; node x.js", "git commit -m \"$NODE_OPTIONS\" && node x.js", "grep `echo NODE_OPTIONS` f; node x.js",
    // A wrapper the guard strips, or a builtin, is not one of the plain tools.
    "time git commit -m NODE_OPTIONS; node x.js", "command grep NODE_OPTIONS f; node x.js", "echo NODE_OPTIONS; node x.js",
    // Text written by the plain tool and then sourced or run by a shell.
    "git log -1 --format=%B > o.sh && git commit -m 'export NODE_OPTIONS=--watch' && . ./o.sh && node x.js",
    "grep -h NODE_OPTIONS notes > o.sh; bash o.sh; node x.js",
    // env -u of anything but the exact name, or env -S, still counts.
    "env -u NODE_OPTIONS -S 'NODE_OPTIONS=--watch node' a.js; node x.js", "env -u NODE_OPTIONS=--watch node a.js; node x.js",
    "env -u NODE_OPTIONS NODE_OPTIONS=--watch node a.js; node x.js",
  ]);
});
