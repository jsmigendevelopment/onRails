// #3339 slice 2: the m1-busy-first example runs the real session-overlap.mjs on synthetic session logs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/session-overlap.mjs";
const DIR = "scripts/lean/examples/m1-busy-first";
const SESSIONS = `${DIR}/sessions`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3339-2: two sessions reading build's entry three times and once show two first reads and two repeat reads", () => {
  const out = run("--json", SESSIONS);
  assert.equal(out.status, 0, out.stderr);
  // Independent expected result, worked out by hand: session one reads build/SKILL.md three times (1 first, 2 repeats),
  // session two reads it once (1 first). Four reads, so a total alone (or an exit code) would hide the split.
  assert.deepEqual(JSON.parse(out.stdout), {
    sessions: 2,
    skills: { build: { first: 2, repeat: 2, references: 0, commands: 0 } },
    total: { first: 2, repeat: 2, references: 0, commands: 0 },
  });
});

test("AC-3339-2: the README's command prints the worked result saved in the example folder", () => {
  const out = run(SESSIONS);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\| build \| 2 \| 2 \| 0 \| 0 \|$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} ${SESSIONS}\n`), "README holds the copyable command");
});

test("AC-3339-2: the example inputs are synthetic Read calls of build's entry, three in one session and one in the other", () => {
  assert.deepEqual(readdirSync(`${REPO}/${SESSIONS}`).sort(), ["one.jsonl", "two.jsonl"]);
  const reads = (name) => readFileSync(`${REPO}/${SESSIONS}/${name}`, "utf8").trim().split("\n").map((line) => {
    const [call] = JSON.parse(line).message.content;
    assert.equal(call.name, "Read");
    assert.match(call.input.file_path, /\/\.agents\/skills\/build\/SKILL\.md$/);
    return call;
  });
  assert.equal(reads("one.jsonl").length, 3);
  assert.equal(reads("two.jsonl").length, 1);
});
