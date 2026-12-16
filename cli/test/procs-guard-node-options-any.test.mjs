// Tests for #1850, security review round 2 of PR 1853, and the CTO's ruling on it: one rule instead of one shell form at a time.
// (1) A text that names NODE_OPTIONS anywhere, quoted or in an eval string, other than in a plain NODE_OPTIONS= or += word the guard
// reads in full with no watch flag, counts as watch mode on for every later part. (2) So does a setter (export, declare, typeset,
// local, readonly, printf -v, read, mapfile, readarray) that names its target through `$`, which the guard can't know.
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
  const home = tmp("procs-node-options-any-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

const blocked = (commands) => {
  for (const command of commands) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.ok(verdict(command, true), `${command} in the background`);
  }
};

test("#1850 round 2, rule 1: NODE_OPTIONS named anywhere but a plain readable assignment makes every later part a watcher", () => {
  blocked([
    "declare -n ref; ref=NODE_OPTIONS; ref=--watch; export NODE_OPTIONS; node app.js &", "for NODE_OPTIONS in --watch; do export NODE_OPTIONS; done; node app.js &",
    ": ${NODE_OPTIONS:=--watch}; export NODE_OPTIONS; node app.js", "echo ${NODE_OPTIONS=--watch} > /dev/null; export NODE_OPTIONS; node app.js &",
    "eval 'export NODE_OPTIONS=--watch'; node app.js &", "eval \"export NODE_OPTIONS=--watch\"; node app.js", "export NODE_OPTIONS; node x.js",
    "export X=NODE_OPTIONS; node x.js", "unset NODE_OPTIONS; node app.js", "export NODE_OPTIONS; pnpm exec node app.js", "export NODE_OPTIONS; bash -c 'node app.js'",
    "NODE_OPTIONS=--watch node a.js; node b.js", "cat <<'EOF' > o.sh\nexport NODE_OPTIONS=--watch\nEOF\n. ./o.sh; node app.js",
    "true # NODE_OPTIONS\nnode app.js",
  ]);
  assert.equal(verdict("eval 'export NODE_OPTIONS=--watch'; node app.js").name, "NODE_OPTIONS=<unknown> node");
  for (const command of ["declare -n ref; ref=NODE_OPTIONS; ref=--watch; export NODE_OPTIONS; node app.js &", "eval 'export NODE_OPTIONS=--watch'; node app.js &"]) {
    assert.equal(hook(command).status, 2, command);
  }
});

test("#1850 round 2, rule 2: a setter that names its target through $ makes every later part a watcher", () => {
  blocked([
    "export $n=--watch; node app.js", "n=NODE_OPTIONS; export $n=--watch; node app.js &", "declare -x \"$n\"=--watch; node app.js", "typeset -x ${n}=--watch; node app.js",
    "readonly $n; node app.js", "local $n=--watch; node app.js", "printf -v \"$n\" %s --watch; export \"$n\"; node app.js", "printf -v$n %s --watch; node app.js",
    "read \"$n\" <<< --watch; node app.js", "read -r -p x $n < f; node app.js", "mapfile -t $n < f; node app.js", "readarray -d , $n < f; node app.js",
    // A name reference names its target through its value, or through the first assignment after it.
    "declare -n r=$x; export r; r=--watch; node app.js", "typeset -n r; r=$x; r=--watch; node app.js &", "local -n r=`cat f`; node app.js",
  ]);
  assert.equal(hook("export $n=--watch; node app.js").status, 2);
});

test("#1850 round 2: a readable NODE_OPTIONS with no watch flag, and setters with plain targets, stay as they were", () => {
  for (const command of [
    "NODE_OPTIONS=--max-old-space-size=4096 node app.js", "NODE_OPTIONS=--max-old-space-size=4096 node a.js; node b.js", "export NODE_OPTIONS=--max-old-space-size=4096; node app.js",
    "NODE_OPTIONS+=' --no-warnings' node x.js; node y.js", "env NODE_OPTIONS=--no-warnings node x.js; node y.js", "echo NODE_OPTIONS=--watch", "git commit -m 'fix NODE_OPTIONS'",
    "node app.js; echo NODE_OPTIONS", "read -p \"$prompt\" line; node x.js", "read -r line < \"$f\"; node x.js", "export PATH=\"$PATH:/opt/bin\"; node x.js",
    "declare -x FOO=\"$BAR\"; node x.js", "printf '%s\\n' \"$x\"; node x.js", "mapfile -t lines < \"$f\"; node x.js",
    "export -n FOO; node x.js",
  ]) {
    assert.equal(verdict(command), null, command);
  }
  assert.equal(hook("NODE_OPTIONS=--max-old-space-size=4096 node app.js").status, 0);
});

test("#1850 round 2: each new block prints a `procs.mjs start` line that passes the guard when fed back", () => {
  for (const command of ["declare -n ref; ref=NODE_OPTIONS; ref=--watch; export NODE_OPTIONS; node app.js &", "export $n=--watch; node app.js",
    "for NODE_OPTIONS in --watch; do export NODE_OPTIONS; done; node app.js &"]) {
    const first = hook(command);
    assert.equal(first.status, 2, command);
    const line = first.stderr.split("\n").find((l) => l.includes(" start --why ")).trim().replace("<why you need it>", "a").replace("<when it stops>", "b");
    const again = hook(line);
    assert.deepEqual([again.status, again.stderr], [0, ""], line);
  }
});
