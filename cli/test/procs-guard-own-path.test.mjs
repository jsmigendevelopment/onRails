// Tests for #1848: the rule-15 guard (procs.mjs guard) treats a `node` command as the registry itself, one that ends by itself, only when
// the script node runs is the kit's own procs.mjs. The word `procs.mjs` elsewhere, a look-alike script or a node flag that is
// long-running by itself never hides a server or a watcher. The kit's own procs.mjs keeps main's verdicts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { commandWords, segments } from "../src/procs-records.mjs";
import * as stop from "../src/procs-stop.mjs";
import { safePath, tmp, unixOnly } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const { classify, guardMessage, longRunning, quote } = stop;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REL = ".agents/skills/ask/scripts/procs.mjs";
const ABS = quote(join(ROOT, REL));
// Looked up, not imported, so red-on-main runs these tests on main and reads its verdicts by assertion (#750). Here, without
// it the kit's own procs.mjs loses the shortcut and AC-1848-4 fails.
const ownScript = (self, cwd) => stop.ownScript?.(self, cwd);
const kit = ownScript(SCRIPT, ROOT);
// The words of a command's last part, as the guard reads them.
const words = (command) => commandWords(segments(command).at(-1).words).words;
const verdict = (command, opts = {}) => longRunning(command, { kit, ...opts });

// The real hook, run the way Claude Code runs it: the tool call on stdin, from the folder the session is in.
function hook(command, { cwd = ROOT, background = false } = {}) {
  const home = tmp("procs-own-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command, run_in_background: background } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd, env, encoding: "utf8", input, timeout: 30_000 });
}

// A folder outside the kit holding scripts named like it: a plain procs.mjs, a copy of the kit's folders, a name that only starts
// with procs.mjs, and links named procs.mjs to a file outside the kit.
function lookAlikes() {
  const dir = tmp("procs-look-alike-");
  mkdirSync(join(dir, ".agents/skills/ask/scripts"), { recursive: true });
  for (const f of ["procs.mjs", "procs.mjs.evil", "evil.mjs", REL]) writeFileSync(join(dir, f), "");
  mkdirSync(join(dir, "link"));
  return dir;
}

test("AC-1848-1: WHEN the guard sees `node --watch app.js procs.mjs` or `node server.mjs ./procs.mjs` THEN it gives the verdict it gives the same command without the `procs.mjs` word", () => {
  const pairs = [
    ["node --watch app.js procs.mjs", "node --watch app.js"],
    ["node server.mjs ./procs.mjs", "node server.mjs"],
    ["node server.mjs -- procs.mjs", "node server.mjs --"],
    [`node server.mjs ${REL}`, "node server.mjs"],
    [`node --watch app.js ${ABS} list`, "node --watch app.js list"],
  ];
  for (const [hidden, bare] of pairs) {
    const want = verdict(bare);
    assert.equal(want?.kind, "long", `the bare form is a server or watcher: ${bare}`);
    assert.equal(verdict(hidden)?.kind, want.kind, hidden);
    assert.equal(verdict(hidden).name, want.name, hidden);
    assert.equal(verdict(`${hidden} &`)?.kind, "long", `${hidden} &`);
    assert.notEqual(classify(words(hidden), 0, { kit, relative: true }).name, "procs", hidden);
  }
  const tried = hook("node --watch app.js procs.mjs");
  assert.equal(tried.status, 2, "the issue's try line: the real hook blocks it");
  assert.match(tried.stderr, /`node --watch` is a long-running command[\s\S]*procs\.mjs start --why/);
});

test("AC-1848-2: WHEN the script `node` runs is a `procs.mjs` outside the kit's scripts folder THEN `classify` does not return the `procs` shortcut", () => {
  const dir = lookAlikes(), own = ownScript(SCRIPT, dir);
  const tail = ["start", "--why", "a", "--until", "b", "--", "node", "server.mjs"];
  for (const script of ["procs.mjs", "./procs.mjs", REL, `./${REL}`, join(dir, "procs.mjs"), join(dir, REL), join(dir, "procs.mjs.evil"), REL.replace(".agents", "x"), "nowhere/procs.mjs"]) {
    const found = classify(["node", script, ...tail], 0, { kit: own, relative: true });
    assert.notEqual(found.name, "procs", script);
    assert.equal(found.kind, "long", `classified on its own terms, so the server it names counts: ${script}`);
  }
  // From a folder that holds a copy of the kit's folders, the relative path names the copy, not the kit.
  const fromCopy = hook(`node ${REL} start --why a --until b -- node server.mjs &`, { cwd: dir });
  assert.equal(fromCopy.status, 2, fromCopy.stderr);
  for (const command of [`node ${quote(join(dir, REL))} start --why a --until b -- node server.mjs`, `node ${quote(join(dir, "procs.mjs"))} wait -- node server.mjs &`]) {
    assert.equal(hook(command).status, 2, command);
  }
});

test("AC-1848-2: WHEN the script `node` runs is a symlink named procs.mjs to a file outside the kit THEN `classify` does not return the `procs` shortcut", unixOnly, () => {
  const dir = lookAlikes();
  symlinkSync(join(dir, "evil.mjs"), join(dir, "link/procs.mjs"));
  symlinkSync(join(dir, "link"), join(dir, "scripts"));
  const own = ownScript(SCRIPT, dir);
  for (const script of ["link/procs.mjs", join(dir, "link/procs.mjs"), join(dir, "scripts/procs.mjs")]) {
    assert.notEqual(classify(["node", script, "start", "--", "node", "server.mjs"], 0, { kit: own, relative: true }).name, "procs", script);
  }
  assert.equal(hook(`node ${quote(join(dir, "link/procs.mjs"))} start --why a --until b -- node server.mjs`).status, 2);
});

test("AC-1848-2: WHEN a relative path to procs.mjs follows a cd, a wrapper or another command THEN only an absolute path can name the kit's own", () => {
  const dir = lookAlikes();
  for (const command of [
    `cd ${quote(dir)} && node ${REL} start --why a --until b -- node server.mjs`,
    `env --chdir=${quote(dir)} node ${REL} start --why a --until b -- node server.mjs`,
    `true; node ${REL} start --why a --until b -- node server.mjs`,
    `bash -c 'node ${REL} start --why a --until b -- node server.mjs'`,
    `pnpm -C ${quote(dir)} exec node ${REL} start --why a --until b -- node server.mjs`,
    `npx --prefix ${quote(dir)} node ${REL} start --why a --until b -- node server.mjs`,
  ]) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.equal(hook(command).status, 2, command);
  }
});

test("AC-1848-3: WHEN the guard sees `node --watch` with the kit's `procs.mjs` THEN it classifies the command as a watcher", () => {
  for (const command of [`node --watch ${REL} list`, `node --watch ${ABS} list`, `node --watch=true ${REL} guard`]) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.match(verdict(command).name, /^node --watch/, command);
    assert.equal(hook(command).status, 2, command);
  }
  // A flag that names a server file before the script counts the same way.
  assert.equal(verdict(`node --import=./server.mjs ${REL} list`)?.kind, "long");
});

test("AC-1848-4: WHEN the kit's own `procs.mjs` runs, in the foreground or the background THEN the verdict is main's", () => {
  const abs = ABS;
  const commands = [
    `node ${REL} start --why a --until b -- node server.mjs`, `node ${REL} start --why a --until b -- pnpm exec tsc --watch`,
    `node ${REL} stop p1234`, `node ${REL} list --mine`, `node ${REL} guard`, `node ${REL} pause`, `node --no-warnings ${REL} list`,
    `node ${abs} start --why a --until b -- node --watch server.js`, `cd apps/web && node ${abs} start --why a --until b -- node server.mjs`,
    `FOO=1 node ${REL} start --why a --until b -- node server.mjs`,
  ];
  for (const command of commands) {
    for (const [form, opts] of [[command, {}], [`${command} &`, {}], [command, { background: true }]]) {
      assert.equal(verdict(form, opts), null, `${form} ${JSON.stringify(opts)}`);
    }
    assert.equal(classify(words(command), 0, { kit, relative: true }).name, "procs", command);
  }
  for (const command of [`node ${REL} start --why a --until b -- node server.mjs &`, `cd apps && node ${abs} start --why a --until b -- node --watch x.js`]) {
    const ran = hook(command);
    assert.deepEqual([ran.status, ran.stderr], [0, ""], command);
  }
  assert.equal(hook(`node ${REL} list`, { background: true }).status, 0);
});

test("AC-1848-4: WHEN the guard blocks a server THEN the line it prints passes the guard, from the repo and after a cd", () => {
  for (const command of ["node server.mjs", "cd apps/web && node --watch app.js"]) {
    const message = guardMessage({ tool_name: "Bash", tool_input: { command } }, `node ${REL}`, `node ${ABS}`, undefined, kit);
    const line = message.split("\n").find((l) => l.includes(" start --why ")).trim();
    assert.equal(verdict(line), null, line);
    assert.equal(hook(line).status, 0, line);
  }
});
