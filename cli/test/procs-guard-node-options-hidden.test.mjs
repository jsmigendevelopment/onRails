// Tests for #1850, security review round 3 of PR 1853, and the CTO's ruling on it: a closed list of forms where the name
// NODE_OPTIONS never appears in full. Every later part counts as watch mode on when the text has an eval part, a source or .
// part of text the guard can't see (narrowed by the CTO's ruling on the regression fix; plain paths: the source test file),
// any ${!...} expansion, or a setter target (export family, printf -v, read, mapfile, readarray) that contains {, *, ? or [.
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
  const home = tmp("procs-node-options-hidden-home-");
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

test("#1850 round 3: an eval part, or a source or . part of unseen text, makes every later part a watcher", () => {
  blocked([
    "a=NODE_; b=OPTIONS; eval \"export $a$b=--watch\"; node app.js &", "eval \"export NODE_\\OPTIONS=--watch\"; node app.js &",
    "eval \"export NODE_OP''TIONS=--watch\"; node app.js &", "eval \"$cmd\"; node app.js", ". <(printf 'export NODE_%s=--watch' OPTIONS); node app.js &",
    // Narrowed by the CTO's ruling on PR 1853's regression fix: these sourced plain paths (./o.sh, o.sh) before, now unseen text.
    ". /dev/stdin <<< x; node app.js", "source <(cat o.sh) && node app.js", "builtin source $f; node app.js", "command eval x; node app.js",
  ]);
  assert.equal(verdict(". /dev/stdin <<< x; node app.js").name, "NODE_OPTIONS=<unknown> node");
  for (const command of ["a=NODE_; b=OPTIONS; eval \"export $a$b=--watch\"; node app.js &", ". <(printf 'export NODE_%s=--watch' OPTIONS); node app.js &"]) {
    assert.equal(hook(command).status, 2, command);
  }
});

test("#1850 round 3: any ${!...} expansion makes every later part a watcher", () => {
  blocked([
    "n=NODE_; n+=OPTIONS; : ${!n:=--watch}; node app.js &", "echo \"${!n}\"; node app.js", "cat <<EOF\n${!n:=--watch}\nEOF\nnode app.js",
  ]);
  assert.equal(hook("n=NODE_; n+=OPTIONS; : ${!n:=--watch}; node app.js &").status, 2);
});

test("#1850 round 3: a setter target with {, *, ? or [ makes every later part a watcher", () => {
  blocked([
    "export NODE_OPTION{S,X}=--watch; node app.js &", "declare -x NODE_OPTION{S,X}=--watch; node app.js", "export NODE_OPTION?=--watch; node app.js",
    "typeset -x NODE_OPTION*=--watch; node app.js", "readonly NODE_OPTIO[N]S; node app.js", "printf -v NODE_OPTION{S,} %s --watch; node app.js",
    "printf -vNODE_OPTION? %s --watch; node app.js", "read NODE_OPTION[S] <<< --watch; node app.js", "mapfile -t NODE_OPTION{S,} < f; node app.js",
    "readarray NODE_OPTION* < f; node app.js",
  ]);
  assert.equal(hook("export NODE_OPTION{S,X}=--watch; node app.js &").status, 2);
});

test("#1850 round 3: no eval, source, ${!...} or built target, or one after the last part, stays as it was", () => {
  for (const command of [
    "node app.js; . ./o.sh", "node app.js; eval x", "export FOO=bar; node x.js", "declare -x FOO={a,b}; node x.js", "read -r -a arr; node x.js",
    "echo \"${n}\" \"${#arr[@]}\"; node x.js", "printf '%s' \"${x}\"; node x.js", "export PATH=\"$PATH:/opt/bin\"; node x.js", "ls *.js; node x.js",
  ]) {
    assert.equal(verdict(command), null, command);
  }
});

test("#1850 round 3: each new block prints a `procs.mjs start` line that passes the guard when fed back", () => {
  for (const command of ["a=NODE_; b=OPTIONS; eval \"export $a$b=--watch\"; node app.js &", "export NODE_OPTION{S,X}=--watch; node app.js &",
    "n=NODE_; n+=OPTIONS; : ${!n:=--watch}; node app.js &"]) {
    const first = hook(command);
    assert.equal(first.status, 2, command);
    const line = first.stderr.split("\n").find((l) => l.includes(" start --why ")).trim().replace("<why you need it>", "a").replace("<when it stops>", "b");
    const again = hook(line);
    assert.deepEqual([again.status, again.stderr], [0, ""], line);
  }
});
