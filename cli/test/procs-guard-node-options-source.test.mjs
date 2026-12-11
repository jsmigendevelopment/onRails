// Tests for #1850, the regression fix on PR 1853 and the CTO's ruling on it: `source` or `.` of a plain file path keeps main's
// verdict, so the sentry add-on's deploy line is not blocked. Only text the guard can't see makes every later part a watcher:
// a process substitution, /dev/stdin or /dev/fd/*, a here-string or heredoc, or a path built with `$` or a backtick.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { longRunning } from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const verdict = (command, background = false) => longRunning(command, { background });
const named = (command) => { const found = verdict(command); return found && { kind: found.kind, name: found.name }; };
const SENTRY = "set -a; . ./.env.sentry.local; set +a; pnpm deploy:test";

function hook(command) {
  const home = tmp("procs-node-options-source-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

test("#1850 regression fix: the sentry add-on's deploy line stays allowed, as on main", () => {
  assert.ok(readFileSync(`${ROOT}stacks/tanstack-start-addons/sentry/ADDON.md`, "utf8").includes(`\`${SENTRY}\``));
  assert.equal(verdict(SENTRY), null);
  assert.deepEqual([hook(SENTRY).status, hook(SENTRY).stderr], [0, ""]);
});

test("#1850 regression fix: source or . of a plain file path gets main's verdict for what follows", () => {
  for (const command of [". ./file; node --watch app.js", "source ./file && node --watch app.js", ". -- lib/env.sh; node --watch app.js"]) {
    assert.deepEqual(named(command), { kind: "long", name: "node --watch" }, command);
  }
  for (const command of [". ./file; node app.js", "source ~/.nvm/nvm.sh && node app.js", "builtin source o.sh; pnpm build", ". ./file <in.txt; node app.js"]) {
    assert.equal(verdict(command), null, command);
  }
});

test("#1850 regression fix: source or . of text the guard can't see makes every later part a watcher", () => {
  const forms = [
    ". <(printf 'export NODE_%s=--watch' OPTIONS); node app.js", "source <(cat o.sh); node app.js",
    ". /dev/stdin <<< x; node app.js", "source /dev/fd/3 3<o.sh; node app.js", "cat o.sh | . /dev/stdin; node app.js",
    ". /proc/self/fd/0 <<< x; node app.js", "source /proc/self/fd/0 <<'EOF'\nexport X=1\nEOF\nnode app.js",
    ". \"$f\"; node app.js", "source ${DIR}/env.sh; node app.js", ". `which env.sh`; node app.js", ". $(mktemp); node app.js",
  ];
  for (const command of forms) {
    // The first part after the source is blocked: `cat o.sh` inside `<(...)` is one too.
    assert.equal(named(command)?.kind, "long", command);
    assert.match(named(command).name, /^NODE_OPTIONS=<unknown> /, command);
    assert.ok(verdict(command, true), `${command} in the background`);
  }
  assert.equal(hook(". /dev/stdin <<< x; node app.js &").status, 2);
});
