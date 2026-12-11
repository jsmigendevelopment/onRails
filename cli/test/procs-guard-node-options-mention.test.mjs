// Tests for #1864: when the rule-15 guard (procs.mjs guard) blocks a later part only because an earlier part names NODE_OPTIONS,
// its message says why and how to split the call, and offers no registry start line. Every verdict stays as #1850 left it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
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

// Main b2d05894's message for a real watcher, word for word, with the hook's own `node <procs.mjs>` in place of S.
const watcherMessage = (name, argv, S = `node ${SCRIPT}`) => [
  `Blocked, and nothing ran: \`${name}\` is a long-running command. AGENTS.md rule 15: start every dev server, preview, watcher and background process through the registry, so it is stopped when its task is done.`,
  "Run this instead (it starts it in the background, records it, and stops it after 2 hours at most). Fill in --why and --until:",
  `  ${S} start --why "<why you need it>" --until "<when it stops>" --for 120 -- ${argv}`,
  `Its first line names the id. When you are done with it, stop it: ${S} stop <id>`,
  "It ends by itself? Run it in the foreground, without & or run_in_background, or limit it: timeout 300 <command>",
  "",
].join("\n");

test("AC-1864-1: WHEN the guard blocks `git commit -m 'fix NODE_OPTIONS' && git push` THEN it exits 2 and its message names the mention, says to run that part in its own Bash call, and holds no `procs.mjs start` line", () => {
  const ran = hook("git commit -m 'fix NODE_OPTIONS' && git push");
  assert.equal(ran.status, 2);
  assert.match(ran.stderr, /`git commit -m 'fix NODE_OPTIONS'`, which names NODE_OPTIONS/);
  assert.match(ran.stderr, /can't tell what node would run with/);
  assert.match(ran.stderr, /Run `git commit -m 'fix NODE_OPTIONS'` in its own Bash call/);
  assert.doesNotMatch(ran.stderr, /procs\.mjs start|start --why|long-running command/);
});

test("AC-1864-1: WHEN other parts that only name NODE_OPTIONS come first THEN each block names that part and offers no start line", () => {
  const cases = {
    "grep -rn NODE_OPTIONS docs; pnpm test": "grep -rn NODE_OPTIONS docs",
    "echo $NODE_OPTIONS; pnpm test": "echo $NODE_OPTIONS",
    "unset NODE_OPTIONS; pnpm test": "unset NODE_OPTIONS",
    "env -u NODE_OPTIONS node x.js; pnpm test": "env -u NODE_OPTIONS node x.js",
    "eval \"echo NODE_OPTIONS\"; node app.js": "eval 'echo NODE_OPTIONS'",
  };
  for (const [command, part] of Object.entries(cases)) {
    const ran = hook(command);
    assert.equal(ran.status, 2, command);
    assert.ok(ran.stderr.includes(`Run \`${part}\` in its own Bash call`), `${command}\n${ran.stderr}`);
    assert.doesNotMatch(ran.stderr, /procs\.mjs start|start --why/, command);
  }
});

test("AC-1864-2: WHEN the guard blocks `NODE_OPTIONS=--watch node app.js` THEN its message is unchanged from main b2d05894", () => {
  const cases = [
    ["NODE_OPTIONS=--watch node app.js", "NODE_OPTIONS=--watch node", "env NODE_OPTIONS=--watch node app.js"],
    ["node --watch app.js", "node --watch", "node --watch app.js"],
    ["export NODE_OPTIONS=--watch; node app.js", "NODE_OPTIONS=--watch node", "node app.js"],
    // A part that names NODE_OPTIONS beside a watch flag may set it, so it keeps the start line (#1850).
    ["printf -v NODE_OPTIONS %s --watch; export NODE_OPTIONS; node app.js", "NODE_OPTIONS=<unknown> node", "node app.js"],
    // A part blocked on its own anyway, a watcher or one sent to the background, keeps the start line after a mention.
    ["echo NODE_OPTIONS; node --watch app.js", "NODE_OPTIONS=<unknown> node", "node --watch app.js"],
    ["echo NODE_OPTIONS; pnpm dev", "NODE_OPTIONS=<unknown> pnpm", "pnpm dev"],
    ["echo NODE_OPTIONS; ./serve.sh &", "NODE_OPTIONS=<unknown> serve.sh", "./serve.sh"],
    // No part names NODE_OPTIONS here, so the eval keeps main's message too.
    ["eval \"$(fnm env)\" && pnpm test", "NODE_OPTIONS=<unknown> pnpm", "pnpm test"],
  ];
  for (const [command, name, argv] of cases) {
    const ran = hook(command);
    assert.equal(ran.status, 2, command);
    assert.equal(ran.stderr, watcherMessage(name, argv), command);
  }
});

// The four #1850 guard test files, each with its sha256 at main b2d05894 (line endings as LF).
const GUARD_FILES = {
  "procs-guard-node-options-any.test.mjs": "2abd9eea9a3a62456f4cc13050cad388740ec020aa9ce0bd0c0d61503fef0326",
  "procs-guard-node-options-set.test.mjs": "c5d293d678bcedecdb6fd47f3b04b31d88d9fc2b60ba9d34e0d0ff489179307e",
  "procs-guard-node-options-hidden.test.mjs": "ed36b1613bc28b8e1cf844cd36cb143daace79c46260b65ec711dfd338885613",
  "procs-guard-node-options-source.test.mjs": "034c4d02723cb1ea578583ef0eeb9580244b33208fec74c5eaa381f9daa43ee1",
};

test("AC-1864-3: WHEN the four #1850 guard test files run THEN they pass unedited", () => {
  for (const [name, sha] of Object.entries(GUARD_FILES)) {
    const text = readFileSync(join(HERE, name), "utf8").replace(/\r\n/g, "\n");
    assert.equal(createHash("sha256").update(text).digest("hex"), sha, `${name} is unedited`);
  }
  const args = ["--require", "./test/safe-path-preload.mjs", "--test", "--test-reporter=tap", ...Object.keys(GUARD_FILES).map((n) => `./test/${n}`)];
  const r = spawnSync(process.execPath, args, { cwd: join(HERE, ".."), env: safeEnv(NESTED), encoding: "utf8", timeout: 240_000 });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.match(r.stdout, /^# pass [1-9]/m, "the files ran");
  assert.match(r.stdout, /^# fail 0$/m);
});
