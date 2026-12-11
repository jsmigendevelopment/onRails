// Tests for #1864: when the rule-15 guard (procs.mjs guard) blocks a later part only because an earlier part names NODE_OPTIONS,
// its message starts with one added line that says so and holds none of the command's text, and main's message follows
// unchanged, start line included. Every verdict stays as #1850 left it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { guardMessage } from "../src/procs-stop.mjs";
import { safeEnv, safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..");
// A nested run reports in TAP, uncoloured, and is not a subtest of this run (as release-tests-green.test.mjs runs one).
const NESTED = { NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined };

// The real hook, as Claude Code runs it: the tool call on stdin, from the repo.
function hook(command) {
  const home = tmp("procs-node-options-mention-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

// Main b2d05894's message for a blocked part, word for word, with the hook's own `node <procs.mjs>` in place of S.
const mainMessage = (name, argv, S = `node ${SCRIPT}`) => [
  `Blocked, and nothing ran: \`${name}\` is a long-running command. AGENTS.md rule 15: start every dev server, preview, watcher and background process through the registry, so it is stopped when its task is done.`,
  "Run this instead (it starts it in the background, records it, and stops it after 2 hours at most). Fill in --why and --until:",
  `  ${S} start --why "<why you need it>" --until "<when it stops>" --for 120 -- ${argv}`,
  `Its first line names the id. When you are done with it, stop it: ${S} stop <id>`,
  "It ends by itself? Run it in the foreground, without & or run_in_background, or limit it: timeout 300 <command>",
  "",
].join("\n");

// The one added line #1864 asks for: the cause and the split, with no text from the command.
const ADDED = "An earlier part of this call names NODE_OPTIONS, so the guard can't tell what node would run with. You can run that part in its own Bash call first.";

/** Asserts the hook blocks command with the added line, then main's message for name and argv unchanged. */
function addedThenMain(command, name, argv) {
  const ran = hook(command);
  assert.equal(ran.status, 2, command);
  assert.equal(ran.stderr, `${ADDED}\n${mainMessage(name, argv)}`, command);
  return ran.stderr.split("\n")[0];
}

test("AC-1864-1: WHEN the guard blocks `git commit -m 'fix NODE_OPTIONS' && git push` THEN it exits 2, one added line says an earlier part names NODE_OPTIONS and to run that part in its own Bash call first, holds no command text, and main's message follows unchanged", () => {
  const line = addedThenMain("git commit -m 'fix NODE_OPTIONS' && git push", "NODE_OPTIONS=<unknown> git", "git push");
  assert.match(line, /earlier part .* names NODE_OPTIONS/);
  assert.match(line, /its own Bash call first/);
  for (const text of ["git", "commit", "fix", "push"]) assert.ok(!line.includes(text), `the added line holds ${text}`);
});

test("AC-1864-1: WHEN other parts that only name NODE_OPTIONS come first THEN the added line comes before main's message", () => {
  addedThenMain("grep -rn NODE_OPTIONS docs; pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test");
  addedThenMain("echo $NODE_OPTIONS; pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test");
  addedThenMain("unset NODE_OPTIONS; pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test");
  addedThenMain("env -u NODE_OPTIONS node x.js; pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test");
  addedThenMain("eval \"echo NODE_OPTIONS\"; node app.js", "NODE_OPTIONS=<unknown> node", "node app.js");
});

test("AC-1864-1: WHEN the registry can't be used THEN the added line still comes first", () => {
  const call = { tool_name: "Bash", tool_input: { command: "git commit -m 'fix NODE_OPTIONS' && git push" } };
  const message = guardMessage(call, "node procs.mjs", "node procs.mjs", () => "it is locked");
  assert.equal(message.split("\n")[0], ADDED);
  assert.match(message.split("\n")[1], /^Blocked, and nothing ran: `NODE_OPTIONS=<unknown> git`/);
  assert.match(message, /The registry can't be used \(it is locked\)\./);
});

test("AC-1864-2: WHEN the guard blocks `NODE_OPTIONS=--watch node app.js` THEN its message is unchanged from main b2d05894", () => {
  const cases = [
    ["NODE_OPTIONS=--watch node app.js", "NODE_OPTIONS=--watch node", "env NODE_OPTIONS=--watch node app.js"],
    ["node --watch app.js", "node --watch", "node --watch app.js"],
    ["export NODE_OPTIONS=--watch; node app.js", "NODE_OPTIONS=--watch node", "node app.js"],
    // No part names NODE_OPTIONS here, so the eval gets no added line.
    ["eval \"$(fnm env)\" && pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test"],
  ];
  for (const [command, name, argv] of cases) {
    const ran = hook(command);
    assert.equal(ran.status, 2, command);
    assert.equal(ran.stderr, mainMessage(name, argv), command);
  }
});

test("#1864 threat 2: WHEN a part after a mention really starts a watcher THEN main's start line follows the added line", () => {
  addedThenMain("echo NODE_OPTIONS; screen -dm node --watch app.js", "NODE_OPTIONS=<unknown> screen", "screen -dm node --watch app.js");
  addedThenMain("echo NODE_OPTIONS; tmux new -d node --watch app.js", "NODE_OPTIONS=<unknown> tmux", "tmux new -d node --watch app.js");
  addedThenMain("echo NODE_OPTIONS; node --watch app.js", "NODE_OPTIONS=<unknown> node", "node --watch app.js");
  addedThenMain("printf -v NODE_OPTIONS %s --watch; export NODE_OPTIONS; node app.js", "NODE_OPTIONS=<unknown> node", "node app.js");
});

test("#1864 threat 3: WHEN the mentioning part quotes shell syntax THEN the added line holds none of it, and the only command text is main's quoted start line", () => {
  const line = addedThenMain("git commit -m 'NODE_OPTIONS&&rm${IFS}-rf${IFS}~' && git push", "NODE_OPTIONS=<unknown> git", "git push");
  for (const text of ["rm", "${IFS}", "&&", "~"]) assert.ok(!line.includes(text), `the added line holds ${text}`);
});

// The four #1850 guard test files. That they are unedited shows in the diff against main, which both reviews check.
const GUARD_FILES = ["any", "set", "hidden", "source"].map((n) => `./test/procs-guard-node-options-${n}.test.mjs`);

/** Asserts that files, run in one nested `node --test` from cli/, all exist and pass. */
function runPasses(files) {
  // Node 22 reads each --test path as a glob and skips one that matches nothing, so the run alone can't show a missing file.
  for (const f of files) assert.ok(statSync(join(HERE, "..", f), { throwIfNoEntry: false })?.isFile(), `${f} names no file`);
  const args = ["--require", "./test/safe-path-preload.mjs", "--test", "--test-reporter=tap", ...files];
  const r = spawnSync(process.execPath, args, { cwd: join(HERE, ".."), env: safeEnv(NESTED), encoding: "utf8", timeout: 240_000 });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.match(r.stdout, /^# pass [1-9]/m, "the files ran");
  assert.match(r.stdout, /^# fail 0$/m);
}

test("AC-1864-3, AC-1868-2: WHEN the four #1850 guard test files exist and run THEN they pass unedited", () => runPasses(GUARD_FILES));

test("AC-1868-1: WHEN one of the four #1850 file names names no file THEN AC-1864-3's run fails", () => {
  for (const missing of GUARD_FILES) {
    const files = GUARD_FILES.map((f) => (f === missing ? f.replace(".test.mjs", "-gone.test.mjs") : f));
    assert.throws(() => runPasses(files), /names no file/, `${missing} renamed`);
  }
});
