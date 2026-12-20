// #3339 slice 3: the m1-busy-price example runs the real repeat-cost.mjs on a synthetic session and kit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/repeat-cost.mjs";
const DIR = "scripts/lean/examples/m1-busy-price";
const SKILLS = `${DIR}/skills`;
const LOGS = `${DIR}/logs`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3339-3: a session opening a 120-byte entry three times attributes 120 bytes to first use and 240 to repeats", () => {
  const out = run("--json", "--skills", SKILLS, LOGS);
  assert.equal(out.status, 0, out.stderr);
  const json = JSON.parse(out.stdout);
  // Independent expected result, worked out by hand: one session, three reads of build/SKILL.md (120 bytes).
  // The first read is first use (1 × 120); the other two are repeats (2 × 120).
  const build = { entryBytes: 120, first: 1, repeat: 2, firstBytes: 120, repeatBytes: 240, commands: 0 };
  assert.equal(json.sessions, 1);
  assert.deepEqual(json.skills, { build });
  assert.deepEqual(json.total, { first: 1, repeat: 2, firstBytes: 120, repeatBytes: 240, commands: 0 });
  assert.deepEqual(json.unpriced, { first: 0, repeat: 0 });
});

test("AC-3339-3: the README's command prints the worked result saved in the example folder", () => {
  const out = run("--skills", SKILLS, LOGS);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\| build \| 120 \| 1 \| 2 \| 120 \| 240 \| 0 \|$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --skills ${SKILLS} ${LOGS}`), "README holds the copyable command");
});

test("AC-3339-3: the example inputs are a 120-byte entry and one session of three entry reads", () => {
  assert.equal(statSync(`${REPO}/${SKILLS}/build/SKILL.md`).size, 120);
  const lines = readFileSync(`${REPO}/${LOGS}/session.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const [call] = line.message.content;
    assert.equal(call.name, "Read");
    assert.equal(call.input.file_path, ".agents/skills/build/SKILL.md");
  }
});
