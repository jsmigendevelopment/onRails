// #3339 slice 1: the m1-busy-reach example runs the real session-reach.mjs on two synthetic sessions and a stand-in kit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/session-reach.mjs";
const DIR = "scripts/lean/examples/m1-busy-reach";
const SKILLS = `${DIR}/skills`;
const SESSIONS = `${DIR}/sessions`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3339-1: one of two sessions loading build three times shows one session reaching build and three build loads", () => {
  const out = run("--json", "--skills", SKILLS, SESSIONS);
  assert.equal(out.status, 0, out.stderr);
  // Independent expected result, worked out by hand: session one reads build/SKILL.md three times (3 loads, 1 session);
  // session two invokes qa once and nothing else (1 invocation, 1 session). Two sessions in all.
  assert.deepEqual(JSON.parse(out.stdout), {
    sessions: 2,
    skills: {
      build: { sessions: 1, invocations: 0, loads: 3 },
      qa: { sessions: 1, invocations: 1, loads: 0 },
      "(other)": { sessions: 0, invocations: 0, loads: 0 },
    },
  });
});

test("AC-3339-1: the README's command prints the worked result saved in the example folder", () => {
  const out = run("--skills", SKILLS, SESSIONS);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\| build \| 1 \| 2 \| 0 \| 3 \|$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --skills ${SKILLS} ${SESSIONS}`), "README holds the copyable command");
});

test("AC-3339-1: the example inputs are two synthetic sessions, three build reads and one qa call", () => {
  assert.deepEqual(readdirSync(`${REPO}/${SESSIONS}`).sort(), ["one.jsonl", "two.jsonl"]);
  const calls = (name) => readFileSync(`${REPO}/${SESSIONS}/${name}`, "utf8").trim().split("\n")
    .map((l) => JSON.parse(l).message.content[0]);
  const one = calls("one.jsonl");
  assert.equal(one.length, 3);
  for (const call of one) {
    assert.equal(call.name, "Read");
    assert.match(call.input.file_path, /\.agents\/skills\/build\/SKILL\.md$/);
  }
  assert.deepEqual(calls("two.jsonl"), [{ type: "tool_use", name: "Skill", input: { skill: "qa" } }]);
  assert.deepEqual(readdirSync(`${REPO}/${SKILLS}`).sort(), ["build", "qa"]);
});
