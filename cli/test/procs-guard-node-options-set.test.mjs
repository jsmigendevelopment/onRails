// Tests for #1850, security review round 1 of PR 1853. (1) `NAME+=value` is an assignment, so `NODE_OPTIONS+=--watch` turns watch
// mode on like `NODE_OPTIONS=--watch`. (2) NODE_OPTIONS set in a way the guard can't read (a builtin such as `printf -v` or `read`,
// `$'...'`, an expansion) fails closed: watch mode counts as on. (3) `timeout`'s `--kill-after` and `--signal` take the next word as
// their value, so the duration after them is found and the one-hour cap applies.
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
function hook(command, background = false) {
  const home = tmp("procs-node-options-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command, run_in_background: background } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

const blocked = (commands) => {
  for (const command of commands) {
    assert.equal(verdict(command)?.kind, "long", command);
    // In the background a setter that isn't known to end (`declare`, `read`) may be the part that blocks it first.
    assert.ok(verdict(command, true), `${command} in the background`);
  }
};

test("#1850 round 1, finding 1: NODE_OPTIONS+= turns watch mode on like NODE_OPTIONS=", () => {
  const forms = [
    "export NODE_OPTIONS+=--watch; node app.js", "declare -x NODE_OPTIONS+=--watch; node app.js &", "NODE_OPTIONS+=--watch node app.js",
    "NODE_OPTIONS+=' --watch'; export NODE_OPTIONS; node app.js &", "typeset -x NODE_OPTIONS+=--watch_path=src; node app.js",
    "node_options+=--watch node app.js", "FOO=1 NODE_OPTIONS+=--watch node app.js", "bash -c 'export NODE_OPTIONS+=--watch; node app.js'",
  ];
  blocked(forms);
  for (const command of forms.slice(0, 4)) assert.equal(hook(command).status, 2, command);
  // A NAME+=value word before a command is an assignment too, so the command after it is read.
  assert.equal(verdict("FOO+=1 pnpm dev")?.kind, "long");
  for (const command of ["NODE_OPTIONS+=' --max-old-space-size=4096' node x.js", "FOO+=1 pnpm test", "export PATH+=:/opt/bin; node x.js"]) {
    assert.equal(verdict(command), null, command);
  }
  // Main read a NAME+=value word as the command, not known to end, and blocked these in the background: the guard catches more, never less.
  for (const command of ["FOO+=1 pnpm test &", "X+=y &"]) assert.ok(verdict(command), command);
  assert.ok(verdict("FOO+=1 pnpm test", true));
});

test("#1850 round 1, finding 2: NODE_OPTIONS set in a way the guard can't read counts as watch mode on", () => {
  blocked([
    "printf -v NODE_OPTIONS %s --watch; export NODE_OPTIONS; node app.js", "printf -vNODE_OPTIONS %s --watch; node app.js",
    "read NODE_OPTIONS <<< --watch; export NODE_OPTIONS; node app.js", "read -r NODE_OPTIONS < opts.txt; node app.js",
    "mapfile -t NODE_OPTIONS <<< --watch; export NODE_OPTIONS; node app.js", "readarray NODE_OPTIONS < opts.txt; node app.js",
    "NODE_OPTIONS=$'--watch' node app.js", "NODE_OPTIONS=$'--wat\\x63h' node app.js", "export NODE_OPTIONS=$'--watch'; node app.js",
    "NODE_OPTIONS=$W node app.js", "NODE_OPTIONS=${W} node app.js", "NODE_OPTIONS=\"$(cat opts.txt)\" node app.js", "NODE_OPTIONS=`cat opts.txt` node app.js",
    "declare -n ref=NODE_OPTIONS; ref=--watch; node app.js", "env NODE_OPTIONS=$'--watch' node app.js",
    // Moved here from the list below by the CTO's ruling on PR 1853 round 2 (option 1): any mention of NODE_OPTIONS but a plain
    // readable assignment makes every later part a watcher. Stricter than before; these two exist only on this PR's branch.
    "export NODE_OPTIONS; node x.js", "export X=NODE_OPTIONS; node x.js",
  ]);
  for (const command of ["printf -v NODE_OPTIONS %s --watch; export NODE_OPTIONS; node app.js", "NODE_OPTIONS=$'--watch' node app.js"]) {
    assert.equal(hook(command).status, 2, command);
  }
});

test("#1850 round 1, finding 2: NODE_OPTIONS the guard can read, and builtins that set other names, stay as they were", () => {
  for (const command of [
    "NODE_OPTIONS=--max-old-space-size=4096 node app.js", "NODE_OPTIONS=\"$NODE_OPTIONS --max-old-space-size=4096\" node app.js",
    "NODE_OPTIONS=\"${NODE_OPTIONS} --no-warnings\" node app.js", "read -r line; node x.js",
    "printf -v out %s x; node x.js", "mapfile -t lines < notes.txt; node x.js", "echo $NODE_OPTIONS", "printf '%s' \"$NODE_OPTIONS\"",
  ]) {
    assert.equal(verdict(command), null, command);
  }
  assert.deepEqual([hook("NODE_OPTIONS=--max-old-space-size=4096 node app.js").status], [0]);
});

test("#1850 round 1, finding 3: timeout's --kill-after and --signal take their value, so a limit over an hour still blocks", () => {
  for (const command of [
    "env -u FOO timeout --kill-after 5 7200 pnpm dev &", "timeout --kill-after 5 7200 pnpm dev &", "timeout --kill-after 5 7200 pnpm dev",
    "timeout --signal KILL 7200 pnpm dev &", "timeout --k 5 7200 pnpm dev", "timeout --si KILL 7200 pnpm dev &", "timeout -vk 5 7200 pnpm dev &",
    "timeout --kill-after 5 --signal INT 7200 pnpm dev", "env -u FOO timeout --signal KILL 7200 node --watch app.js",
  ]) {
    assert.equal(verdict(command)?.kind, "long", command);
  }
  for (const command of ["env -u FOO timeout --kill-after 5 7200 pnpm dev &", "timeout --kill-after 5 7200 pnpm dev &"]) assert.equal(hook(command).status, 2, command);
  // An hour or less still limits it.
  for (const command of ["timeout --kill-after 5 60 pnpm dev &", "timeout --signal=KILL 60 pnpm dev", "env -u FOO timeout --kill-after 5 60 pnpm dev &",
    "timeout -k 5 60 pnpm dev &", "timeout -s KILL 30 pnpm exec vite preview &", "timeout --kill-after=5 3600 pnpm dev &"]) {
    assert.equal(verdict(command), null, command);
  }
});

test("#1850 round 1: each new block prints a `procs.mjs start` line that passes the guard when fed back", () => {
  for (const command of ["NODE_OPTIONS+=--watch node app.js", "printf -v NODE_OPTIONS %s --watch; export NODE_OPTIONS; node app.js",
    "NODE_OPTIONS=$'--watch' node app.js", "timeout --kill-after 5 7200 pnpm dev &"]) {
    const first = hook(command);
    assert.equal(first.status, 2, command);
    const line = first.stderr.split("\n").find((l) => l.includes(" start --why ")).trim().replace("<why you need it>", "a").replace("<when it stops>", "b");
    const again = hook(line);
    assert.deepEqual([again.status, again.stderr], [0, ""], line);
  }
});
