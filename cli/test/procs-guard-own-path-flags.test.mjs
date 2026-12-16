// Tests for #1848, review round 1 of PR 1849. (1) A node flag that takes a value can carry the kit's procs.mjs as that value, and node then
// runs something else: the shortcut is taken only when the word right after `node` is the kit's script. (2) The guard prints its
// `procs.mjs start` line with the kit script's absolute path, so the line passes when fed back from a second checkout of the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { commandWords, segments } from "../src/procs-records.mjs";
import * as stop from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const { classify, longRunning, quote } = stop;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REL = ".agents/skills/ask/scripts/procs.mjs";
const ABS = quote(join(ROOT, REL));
// Looked up, not imported, so red-on-main can run this file on main (#750).
const kit = stop.ownScript?.(SCRIPT, ROOT);
const words = (command) => commandWords(segments(command).at(-1).words).words;
const verdict = (command) => longRunning(command, { kit });

// The real hook, as Claude Code runs it: from the folder the session is in, with that folder as the call's cwd.
function hook(command, cwd = ROOT) {
  const home = tmp("procs-flags-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd, env, encoding: "utf8", input, timeout: 30_000 });
}

// The kit's path as the value of a node flag; node runs the word after it, or no script at all.
const FLAG_FORMS = (k) => [
  `node --env-file ${k} --watch app.js`, `node --import ${k} server.js`, `node -r ${k} server.js`, `node --loader ${k} server.js`,
  `node --title ${k} --watch app.js`, `node -C ${k} --watch app.js`, `node --watch-path ${k} --watch app.js`, `node --eval=1 ${k} server.js`,
  `node --no-warnings --import ${k} server.js`, `node --no-warnings=1 ${k} server.js`,
];

test("AC-1848-3: WHEN a node flag that takes a value carries the kit's procs.mjs THEN the command takes no shortcut and its server or watcher counts", () => {
  for (const command of [...FLAG_FORMS(REL), ...FLAG_FORMS(ABS)]) {
    assert.notEqual(classify(words(command), 0, { kit, relative: true }).name, "procs", command);
    assert.equal(verdict(command)?.kind, "long", command);
    assert.equal(verdict(`${command} &`)?.kind, "long", `${command} &`);
  }
  // node runs no script here, so the kit's path is no script node runs.
  assert.notEqual(classify(words(`node --run=dev ${REL}`), 0, { kit, relative: true }).name, "procs");
  assert.notEqual(classify(words(`node -- ${REL} start -- node server.mjs`), 0, { kit, relative: true }).name, "procs");
  for (const command of [FLAG_FORMS(REL)[0], FLAG_FORMS(ABS)[1], FLAG_FORMS(REL)[4]]) assert.equal(hook(command).status, 2, command);
});

test("AC-1848-3: WHEN the flag form is wrapped in pnpm exec, npx, bash -c, env or nohup THEN it still takes no shortcut", () => {
  const wrapped = [
    `pnpm exec node --import ${ABS} server.js`, `npx node -r ${ABS} server.js`, `bash -c 'node --env-file ${ABS} --watch app.js'`,
    `env node --title ${ABS} --watch app.js`, `nohup node -C ${ABS} --watch app.js &`, `env FOO=1 node --env-file ${REL} --watch app.js`,
  ];
  for (const command of wrapped) {
    assert.equal(verdict(command)?.kind, "long", command);
    assert.equal(hook(command).status, 2, command);
  }
});

test("AC-1848-4: WHEN the guard blocks a watcher or a server from a second checkout of the repo THEN the line it prints passes when fed back from there", () => {
  const other = tmp("procs-second-checkout-");
  mkdirSync(join(other, ".agents/skills/ask/scripts"), { recursive: true });
  writeFileSync(join(other, REL), "");
  for (const command of ["tsc --watch", "node server.mjs", "vitest --ui"]) {
    const first = hook(command, other);
    assert.equal(first.status, 2, `${command}: ${first.stderr}`);
    const line = first.stderr.split("\n").find((l) => l.includes(" start --why ")).trim();
    assert.ok(line.startsWith(`node ${ABS} start `), `the printed line names the kit script by its absolute path: ${line}`);
    const again = hook(line, other);
    assert.deepEqual([again.status, again.stderr], [0, ""], line);
  }
});
