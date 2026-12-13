// Tests for #2028: the rule-15 guard (procs.mjs guard) no longer puts the rest of a call under an unknown NODE_OPTIONS when an
// earlier part names it only in a quoted search pattern of a plain grep or rg, whose output goes nowhere the guard can't follow.
// Every other mention still fails closed as #1850 and #1864 left it: the expected verdicts below are main d7fe6051's.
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
  const home = tmp("procs-node-options-quoted-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

// The line main puts first when only an earlier part's mention made it block (#1864).
const ADDED = "An earlier part of this call names NODE_OPTIONS, so the guard can't tell what node would run with.";

/** Asserts each [command, name] blocks in the foreground and the background, named as main names it, with the mention cue. */
function stillBlocked(cases) {
  for (const [command, name] of cases) {
    const found = verdict(command);
    assert.equal(found?.kind, "long", command);
    assert.equal(found.name, name, command);
    assert.equal(found.mention, true, command);
    assert.ok(verdict(command, true), `${command} in the background`);
  }
}

test("AC-2028-1: WHEN an earlier part names NODE_OPTIONS only in a quoted pattern of grep or rg THEN the later parts are judged as if it weren't named", () => {
  for (const command of [
    // The two searches refused in this session (#1228, 7673931953 and 7673975370).
    "grep -n 'NODE_OPTIONS' scripts/related-tests.mjs | head",
    "grep -rn \"env.NODE_OPTIONS ?? ''\" cli | head",
    "rg 'NODE_OPTIONS' docs; pnpm test",
    "grep -n \"NODE_OPTIONS\" app.js && node app.js",
    "rg -n 'NODE_OPTIONS' . | wc -l",
    "grep -c 'NODE_OPTIONS' f 2>/dev/null | tail -1; node x.js",
    "grep -rn 'NODE_OPTIONS' cli 2>&1 | grep -v test | cut -c1-80 | uniq; pnpm test",
    "grep -n 'NODE_OPTIONS' a.js & node b.js",
  ]) {
    assert.equal(verdict(command), null, command);
    // In the background a part not known to end (cut) is still blocked by its own rule, never as run under NODE_OPTIONS.
    assert.doesNotMatch(verdict(command, true)?.name ?? "", /^NODE_OPTIONS=/, `${command} in the background`);
  }
});

test("AC-2028-1: WHEN the hook gets a quoted grep pattern that names NODE_OPTIONS, piped into head THEN it lets the call run", () => {
  const ran = hook("grep -n 'NODE_OPTIONS' scripts/related-tests.mjs | head");
  assert.deepEqual([ran.status, ran.stderr], [0, ""]);
});

test("AC-2028-1: WHEN a later part really starts a watcher THEN it is still blocked, without the mention line", () => {
  const found = verdict("grep -n 'NODE_OPTIONS' a.js; node --watch app.js");
  assert.deepEqual([found?.kind, found?.name, found?.mention], ["long", "node --watch", undefined]);
  assert.equal(verdict("grep 'NODE_OPTIONS' f; pnpm dev")?.name, "pnpm dev");
});

test("AC-2028-2: WHEN the mention is unquoted, partly quoted, or its argument holds `$`, a backtick or eval THEN the guard blocks as on main", () => {
  stillBlocked([
    ["grep -rn NODE_OPTIONS docs; pnpm test", "NODE_OPTIONS=<unknown> pnpm"],
    ["grep NODE_'OPTIONS' f; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep --regexp='NODE_OPTIONS' f; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep \"$NODE_OPTIONS\" f; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep '${NODE_OPTIONS}' f; pnpm test", "NODE_OPTIONS=<unknown> pnpm"],
    ["grep \"`echo NODE_OPTIONS`\" f; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep 'eval NODE_OPTIONS' f; node app.js", "NODE_OPTIONS=<unknown> node"],
  ]);
});

test("AC-2028-2: WHEN a later part sets, exports or names NODE_OPTIONS after a quoted grep THEN the guard blocks as on main", () => {
  stillBlocked([
    ["grep 'NODE_OPTIONS' f; export NODE_OPTIONS; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep 'NODE_OPTIONS' f; true # NODE_OPTIONS", "NODE_OPTIONS=<unknown> true"],
  ]);
  assert.equal(verdict("grep 'NODE_OPTIONS' f; NODE_OPTIONS=--watch node app.js")?.name, "NODE_OPTIONS=--watch node");
  assert.equal(verdict("export $(grep 'NODE_OPTIONS' vars.txt); node app.js")?.name, "NODE_OPTIONS=<unknown> grep");
});

test("AC-2028-2: WHEN a commit message names NODE_OPTIONS THEN the guard blocks as on main, which AC-1864-1's unedited test requires", () => {
  stillBlocked([
    ["git commit -m 'fix NODE_OPTIONS' && git push", "NODE_OPTIONS=<unknown> git"],
    ["git commit -q -m \"drops reporters named in NODE_OPTIONS\" && git log --oneline -1", "NODE_OPTIONS=<unknown> git"],
  ]);
});

test("AC-2028-2: WHEN the quoted grep's output can reach a shell, a file or a substitution THEN the guard blocks as on main", () => {
  stillBlocked([
    ["grep 'NODE_OPTIONS' f | sh", "NODE_OPTIONS=<unknown> sh"],
    ["grep 'NODE_OPTIONS' f | head | sh", "NODE_OPTIONS=<unknown> head"],
    ["grep -H --label='NODE_OPTIONS=--watch node app.js' x | bash", "NODE_OPTIONS=<unknown> bash"],
    ["rg -r 'NODE_OPTIONS=--watch node app.js' x f | xargs env", "NODE_OPTIONS=<unknown> xargs"],
    ["grep 'NODE_OPTIONS' f | tee o.sh; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> tee"],
    ["grep 'NODE_OPTIONS' f > o.sh; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> ."],
    ["grep 'NODE_OPTIONS' f >> o.sh; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> ."],
    ["grep 'NODE_OPTIONS' f 1>&2; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["exec > o.sh; grep 'NODE_OPTIONS' f; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> ."],
    ["env $(grep 'NODE_OPTIONS' f) node app.js", "NODE_OPTIONS=<unknown> node"],
    ["x=$(true; grep 'NODE_OPTIONS' f; true); node app.js", "NODE_OPTIONS=<unknown> true"],
    ["grep 'NODE_OPTIONS' <(cat f); node app.js", "NODE_OPTIONS=<unknown> cat"],
    ["{ true; grep 'NODE_OPTIONS' f; } | sh; node app.js", "NODE_OPTIONS=<unknown> sh"],
    ["(grep 'NODE_OPTIONS' f) | sh; node app.js", "NODE_OPTIONS=<unknown> sh"],
    ["for f in a; do grep 'NODE_OPTIONS' f; done | sh; node app.js", "NODE_OPTIONS=<unknown> sh"],
  ]);
});

test("AC-2028-2: WHEN another part of the call can turn the search into code (alias, trap, enable, function, source, a built name) THEN the guard blocks as on main", () => {
  stillBlocked([
    "trap 'eval \"${BASH_COMMAND//grep /}\"' DEBUG; grep 'export NODE_OPTIONS=--watch' f", "alias grep='eval ';grep 'export NODE_OPTIONS=--watch'",
    "builtin alias grep='eval '; grep 'export NODE_OPTIONS=--watch'", "a=alias; $a grep='eval '; grep 'export NODE_OPTIONS=--watch'",
    "enable -f ./x.so grep; grep 'NODE_OPTIONS' f", ". ./defs.sh; grep 'NODE_OPTIONS' f", "function grep { eval \"$1\"; }; grep 'export NODE_OPTIONS=--watch'",
    "grep 'NODE_OPTIONS' f | read -r x",
    "BASH_ALIASES[grep]='eval '\ngrep 'export NODE_OPTIONS=--watch'", "BASH_ALIASES[grep]+='eval '\ngrep 'export NODE_OPTIONS=--watch'",
  ].map((first) => [`${first}; node app.js`, "NODE_OPTIONS=<unknown> node"]));
  stillBlocked([
    ["grep 'NODE_OPTIONS' f |& sh", "NODE_OPTIONS=<unknown> sh"],
    ["grep 'NODE_OPTIONS' f | head -c 100 | sh", "NODE_OPTIONS=<unknown> head"],
    ["grep 'NODE_OPTIONS' f >| o.sh; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> o.sh"],
    ["grep 'NODE_OPTIONS' f&>o.sh; . ./o.sh; node app.js", "NODE_OPTIONS=<unknown> ."],
  ]);
});

test("AC-2028-2: WHEN the quoted grep is piped into uniq with an output operand, or `--` or a `-` before more words THEN the guard blocks as on main", () => {
  stillBlocked([
    ["grep 'NODE_OPTIONS' f | uniq - o.sh", "NODE_OPTIONS=<unknown> uniq"],
    ["grep -H '--label=export NODE_OPTIONS=--watch; node app.js #' x - <<<x | uniq - o.sh; bash o.sh", "NODE_OPTIONS=<unknown> uniq"],
    ["grep 'NODE_OPTIONS' f | uniq -- - -o.sh; node app.js", "NODE_OPTIONS=<unknown> uniq"],
    ["grep 'NODE_OPTIONS' f | uniq - -o.sh; node app.js", "NODE_OPTIONS=<unknown> uniq"],
    ["grep 'NODE_OPTIONS' f | uniq -f 1 o.sh; node app.js", "NODE_OPTIONS=<unknown> uniq"],
  ]);
  assert.equal(verdict("grep -n 'NODE_OPTIONS' a.js | uniq -c -; node app.js"), null);
});

test("AC-2028-2: WHEN an earlier part rebinds grep through hash, BASH_CMDS or a PATH change THEN the guard blocks as on main", () => {
  stillBlocked([
    "hash -p /bin/bash grep", "builtin hash -p /bin/bash grep", "BASH_CMDS[grep]=/bin/bash", "PATH=/tmp/evil:/usr/bin:/bin",
    "export PATH=/tmp/evil:/usr/bin:/bin", "export PA''TH=/tmp/evil", "declare -x PATH=/tmp/evil", "readonly PATH=/tmp/evil",
  ].map((first) => [`${first}; grep -c 'export NODE_OPTIONS=--watch; node app.js'; true`, "NODE_OPTIONS=<unknown> true"]));
});

test("AC-2028-2: WHEN an earlier command word is built by braces or a glob (al{i,}as, [a]lias) THEN the guard blocks as on main", () => {
  stillBlocked([
    "al{i,}as grep='eval '; grep 'export NODE_OPTIONS=--watch'", "[a]lias grep='eval '; grep 'export NODE_OPTIONS=--watch'",
  ].map((first) => [`${first}; node app.js`, "NODE_OPTIONS=<unknown> node"]));
});

test("AC-2028-2: WHEN the call holds a `$` or a backtick anywhere THEN a quoted grep gets no narrowing, since $'...' reads out of step with bash (#2003)", () => {
  stillBlocked([
    ["echo $'\\'' ; true ' ; grep ' ; export NODE_OPTIONS=--watch ; true ' f \\' ; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["echo $HOME; grep -n 'NODE_OPTIONS' a.js; node app.js", "NODE_OPTIONS=<unknown> node"],
    ["grep -n 'NODE_OPTIONS' a.js; echo `date`; node app.js", "NODE_OPTIONS=<unknown> echo"],
  ]);
});

test("AC-2028-3: WHEN NODE_OPTIONS sits in a quoted argument of a command that may run it as code THEN the guard still blocks", () => {
  stillBlocked([
    "sh -c 'echo NODE_OPTIONS'", "bash -c \"grep 'NODE_OPTIONS' f\"", "eval 'grep NODE_OPTIONS f'", "env grep 'NODE_OPTIONS' f",
    "node -e 'process.env.NODE_OPTIONS'", "xargs grep 'NODE_OPTIONS' < f", "find . -exec grep 'NODE_OPTIONS' {} +", "ssh host 'grep NODE_OPTIONS f'",
    "sudo grep 'NODE_OPTIONS' f", "nohup grep 'NODE_OPTIONS' f", "timeout 5 grep 'NODE_OPTIONS' f", "nice grep 'NODE_OPTIONS' f",
    "time grep 'NODE_OPTIONS' f", "command grep 'NODE_OPTIONS' f", "exec grep 'NODE_OPTIONS' f", "source 'NODE_OPTIONS.sh'",
    ". './NODE_OPTIONS.sh'", "perl -e 'print \"NODE_OPTIONS\"'", "python3 -c 'print(\"NODE_OPTIONS\")'", "git -c 'core.pager=NODE_OPTIONS' log",
    "git grep -O'sh' 'NODE_OPTIONS'", "rg --pre ./x 'NODE_OPTIONS' .", "rg --hostname-bin=./x 'NODE_OPTIONS' .", "egrep 'NODE_OPTIONS' f",
    "./grep 'NODE_OPTIONS' f", "FOO=1 grep 'NODE_OPTIONS' f", "echo 'NODE_OPTIONS'", "printf 'NODE_OPTIONS'",
  ].map((first) => [`${first}; node app.js`, "NODE_OPTIONS=<unknown> node"]));
});

test("AC-2028-3: WHEN the hook gets `sh -c` with a quoted mention before node THEN it exits 2 with main's mention line first", () => {
  const ran = hook("sh -c 'echo NODE_OPTIONS'; node app.js");
  assert.equal(ran.status, 2);
  assert.ok(ran.stderr.startsWith(ADDED), ran.stderr);
});
