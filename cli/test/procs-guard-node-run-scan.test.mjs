// Tests for #1854: the rule-15 guard's `node --run` scan stops at the file node runs, so a `--run` among that file's own
// arguments is the file's, while `node --run <script>` after node's own flags, and their values, stays blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { longRunning } from "../src/procs-stop.mjs";

const verdict = (command) => longRunning(command);
const pick = (found) => found && { kind: found.kind, name: found.name };

test("AC-1854-1: WHEN the guard sees `node --enable-source-maps scripts/x.mjs --run dev` or `node --no-warnings app.js --run dev` THEN it allows it, as main does", () => {
  for (const command of ["node --enable-source-maps scripts/x.mjs --run dev", "node --no-warnings app.js --run dev"]) assert.equal(verdict(command), null, command);
});

test("AC-1854-2: WHEN the guard sees `node --run dev`, `node --no-warnings --run dev`, `node --env-file app.vars --run dev` or `node -r ./x.cjs --run dev` THEN it still blocks it", () => {
  for (const command of ["node --run dev", "node --no-warnings --run dev", "node --env-file app.vars --run dev", "node -r ./x.cjs --run dev"]) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
  }
});

test("#1854 threat 1: node's own flags and their values never hide `--run dev`", () => {
  for (const command of ["node --run=dev", "node --env_file app.vars --run dev", "node -e 1 --run dev", "node -p 1 --run dev", "node --import ./x.mjs --run dev",
    "node --title app.js --run dev", "node --no-warnings --env-file app.vars -r ./x.cjs --run dev", "node --stack-size=2000 --run dev"]) {
    assert.equal(verdict(command)?.kind, "long", command);
  }
  // A flag this node doesn't know may take the next word as its value, so the scan reads on past that word.
  assert.equal(verdict("node --flag-from-a-later-node value --run dev")?.kind, "long");
});

// Every option `node --help` lists with a value it takes after `=` (`--title=...`, `-r, --require=...`), not an optional one (`--inspect[=...]`).
function helpValueFlags() {
  const help = spawnSync(process.execPath, ["--help"], { encoding: "utf8", env: {} }).stdout;
  const flags = help.split("\n").flatMap((line) => /^ {2}(-[\w-]+(?:, -[\w-]+)*)=/.exec(line)?.[1].split(", ") ?? []);
  return flags.filter((flag) => flag !== "--run");
}

test("#1854 threat 1: every option `node --help` says takes a value is read as taking one", () => {
  const flags = helpValueFlags();
  assert.ok(flags.length > 40, `node --help listed ${flags.length} value options`);
  for (const flag of flags) assert.equal(verdict(`node ${flag} app.js --run dev`)?.kind, "long", flag);
});
