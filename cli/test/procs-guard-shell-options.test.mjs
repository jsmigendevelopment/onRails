// Tests for #2296: the rule-15 guard read a shell's -c text only as the word right after an option ending in c, so an option
// joined to -c (`bash -ce '<text>'`) or between -c and the text (`bash -c -e '<text>'`) hid a server. Now the text is also the
// first word after the shell's options, as bash reads them. The hook's path: procs.mjs guard, fed hook JSON on stdin; nothing it names is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { guardMessage } from "../src/procs-stop.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SHELLS = ["bash", "sh", "zsh", "dash"];

// The real hook, as Claude Code runs it: the tool call on stdin, from the repo.
function hook(command, tool_input = { command }) {
  const home = tmp("procs-shell-options-home-");
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env: safeEnv({ HOME: home, USERPROFILE: home }), encoding: "utf8", input, timeout: 30_000 });
}
const says = (tool_input) => guardMessage({ tool_name: "Bash", tool_input }, "node procs.mjs");
const withShell = (shell, command) => command.replace(/^bash /, `${shell} `);

// The issue's "Try it" calls, each exit 0 on main 91bc688.
const TRY_IT = ["bash -ce 'npm run dev'", "bash -c -e 'npm run dev'"];

test("AC-2296-1: WHEN the guard gets either \"Try it\" call THEN it exits 2", () => {
  for (const command of TRY_IT) {
    const run = hook(command);
    assert.equal(run.status, 2, command);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^Blocked, and nothing ran: `npm dev` is a long-running command\./, command);
  }
});

test("AC-2296-2: WHEN the guard gets `bash -ce 'echo hi'` THEN it exits 0, as `bash -c 'echo hi'` does", () => {
  for (const command of ["bash -ce 'echo hi'", "bash -c 'echo hi'"]) {
    const run = hook(command);
    assert.deepEqual([run.status, run.stdout, run.stderr], [0, "", ""], command);
  }
});

// Threat 1 and 3: the options bash, sh, zsh and dash read before the text, joined to -c or apart from it, never hide the text.
test("#2296 threat 1 and 3: an option joined to -c, or between the options and the text, never hides a server", () => {
  const blocked = [...TRY_IT, "bash -ec -x 'npm run dev'", "bash -xce 'npm run dev'", "bash -c -e -x 'npm run dev'", "bash -c +e 'npm run dev'",
    "bash +c 'npm run dev'", "bash -c -o pipefail 'npm run dev'", "bash -co pipefail 'npm run dev'", "bash -oc pipefail 'npm run dev'",
    "bash -o pipefail -ce 'npm run dev'", "bash -cO extglob 'npm run dev'", "bash -c +O extglob -e 'npm run dev'",
    "bash --norc -ce 'npm run dev'", "bash --rcfile x.rc -c -e 'npm run dev'", "bash -ce \"sh -c -e 'vite preview'\"",
    "cd app && bash -ce 'pnpm dev'", "bash -c -e 'pnpm dev' &", "timeout 9000 bash -ce 'npm run dev'"];
  for (const command of blocked.flatMap((c) => SHELLS.map((s) => withShell(s, c)))) {
    assert.match(says({ command }) ?? "", /^Blocked, and nothing ran: /, command);
  }
  for (const command of TRY_IT.map((c) => withShell("dash", c))) assert.equal(hook(command).status, 2, command);
  // A list of words is read the same way, as is run_in_background with a text that isn't known to end.
  assert.notEqual(says({ command: ["bash", "-ce", "npm run dev"] }), null);
  assert.notEqual(says({ command: ["sh", "-c", "-e", "npm run dev"] }), null);
  assert.notEqual(says({ command: "bash -c -e 'tail -F x.log'", run_in_background: true }), null);
});

// Threat 2: every call main blocks is still blocked, main's reading of the text included (the word after an option ending in c).
test("#2296 threat 2: every way main finds the text still blocks", () => {
  const blocked = ["bash -c 'npm run dev'", "bash -lc 'pnpm dev'", "bash -ec 'npm run dev'", "bash -e -c 'npm run dev'",
    "bash --norc -c 'npm run dev'", "bash x.sh -c 'npm run dev'", "bash -O -c 'npm run dev'", "bash -c -- 'echo hi' &"];
  for (const command of blocked.flatMap((c) => SHELLS.map((s) => withShell(s, c)))) assert.notEqual(says({ command }), null, command);
  assert.notEqual(says({ command: "bash -c -e 'echo hi'", run_in_background: true }), null, "main reads -e as the text, not known to end");
  // Where main finds no text, it reads the shell itself as not known to end, so run_in_background or a trailing & still blocks.
  for (const command of ["bash -ce 'echo hi'", "bash -ce 'echo hi' -c", "bash +c 'echo hi'"].flatMap((c) => SHELLS.map((s) => withShell(s, c)))) {
    assert.notEqual(says({ command, run_in_background: true }), null, `${command} (run_in_background)`);
    assert.notEqual(says({ command: `${command} &` }), null, `${command} &`);
  }
});

test("#2296: a text known to end still runs, however the options are written", () => {
  const allowed = ["bash -c -e 'echo hi'", "bash -xce 'git status'", "bash -o pipefail -ce 'ls | wc -l'", "bash +c 'echo hi'",
    "bash -c -e 'echo hi' 'npm run dev'", "grep -ce 'npm run dev' notes.md", "bash -ce 'npm run build'"];
  for (const command of allowed.flatMap((c) => SHELLS.map((s) => withShell(s, c)))) assert.equal(says({ command }), null, command);
});
