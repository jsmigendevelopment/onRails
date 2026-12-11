// Tests for #1872 (#1785's threat 1): `procs.mjs wait` and `procs.mjs quiet` add no guard rule. Each form below, chained,
// piped, backgrounded or from a look-alike path, gets the exit code the rule-15 guard (procs.mjs guard) gave it on main
// e35d8fb2 before #1785, pinned here. The real hook runs, the way Claude Code runs it: the tool call on stdin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REL = ".agents/skills/ask/scripts/procs.mjs";
const W = "wait p1a2b --for '^GATE ' --max 540";
const Q = "quiet --minutes 10 --max 540";

// [command, exit code on main, run_in_background]. 0: allowed. 2: blocked, with the registry line to use.
const FORMS = [
  // chained
  [`node ${REL} ${W} && pnpm dev`, 2],
  [`pnpm dev && node ${REL} ${W}`, 2],
  [`node ${REL} ${Q}; npm run dev`, 2],
  [`node ${REL} ${Q} && node ${REL} ${W}`, 0],
  [`node ${REL} ${W} || vite`, 2],
  // piped
  [`node ${REL} ${W} | tail -f x.log`, 2],
  [`node ${REL} ${Q} | tee q.txt`, 0],
  [`pnpm dev | node ${REL} ${W}`, 2],
  [`tail -f x.log | node ${REL} ${W}`, 2],
  // backgrounded
  [`node ${REL} ${W} &`, 0],
  [`node ${REL} ${Q} &`, 0],
  [`nohup node ${REL} ${W} &`, 0],
  [`setsid node ${REL} ${Q}`, 0],
  [`node ${REL} ${W}`, 0, true],
  [`node ${REL} ${Q}`, 0, true],
  // look-alikes
  [`node procs.mjs ${W}`, 0],
  [`node scripts/procs.mjs ${W}`, 0],
  [`node /tmp/x/${REL} ${Q}`, 0],
  [`node ${REL}.evil ${W}`, 0],
  [`node --watch ${REL} ${W}`, 2],
  [`node -r ./x.js ${REL} ${Q}`, 0],
  [`NODE_OPTIONS=--watch node ${REL} ${W}`, 2],
  [`timeout 600 node ${REL} ${Q}`, 0],
  [`node server.mjs ${REL} ${W}`, 2],
  [`node --watch app.js ${REL} ${Q}`, 2],
];

function hook(command, background) {
  const home = tmp("procs-forms-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command, run_in_background: background } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

test("AC-1-1 (#1872): WHEN the guard hook sees `procs.mjs wait` or `procs.mjs quiet` chained, piped, backgrounded or from a look-alike path THEN its exit code equals the one pinned for that form", () => {
  const off = [];
  for (const [command, want, background = false] of FORMS) {
    const got = hook(command, background).status;
    if (got !== want) off.push(`${got} (main ${want})${background ? " in the background" : ""}: ${command}`);
  }
  assert.deepEqual(off, [], "every form keeps main's verdict");
  assert.ok(FORMS.some(([, want]) => want === 2) && FORMS.some(([, want]) => want === 0), "the list holds forms main blocks and forms it allows");
});

test("the same forms run from an absolute kit path keep main's verdict too", () => {
  for (const [command, want] of [[`node ${join(ROOT, REL)} ${W} && pnpm dev`, 2], [`node ${join(ROOT, REL)} ${Q} &`, 0], [`cd ${ROOT} && node ${REL} ${W}`, 0]]) {
    assert.equal(hook(command, false).status, want, command);
  }
});
