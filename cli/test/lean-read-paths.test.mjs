// #3056 slice 2: scripts/lean/read-paths.mjs compares paired task read paths before and after a move. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, format, readPaths } from "../../scripts/lean/read-paths.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/read-paths.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });
const log = (...lines) => `${[...lines, "$ echo private-log-text"].join("\n")}\n`;

/** Old tree: alpha entry 900 B. New tree: alpha entry 500 B + a 450 B reference. One paired task reads the full path. */
function fixture(extra = () => {}) {
  const dir = tmp("onrails-lean-readpaths-");
  put(dir, "old/skills/alpha/SKILL.md", "a".repeat(900));
  put(dir, "new/skills/alpha/SKILL.md", "a".repeat(500));
  put(dir, "new/skills/alpha/references/detail.md", "r".repeat(450));
  put(dir, "old/logs/task-private-name.jsonl", log(read("alpha/SKILL.md")));
  put(dir, "new/logs/task-private-name.jsonl", log(read("alpha/SKILL.md"), read("alpha/references/detail.md")));
  extra(dir);
  return dir;
}

const sides = (dir) => ({
  oldSkills: join(dir, "old/skills"), oldLogs: join(dir, "old/logs"), newSkills: join(dir, "new/skills"), newLogs: join(dir, "new/logs"),
});
const run = (dir, ...flags) => {
  const s = sides(dir);
  return spawnSync(process.execPath, [SCRIPT, ...flags, "--old-skills", s.oldSkills, "--old-logs", s.oldLogs, "--new-skills", s.newSkills, "--new-logs", s.newLogs], { encoding: "utf8", env: safeEnv() });
};

test("AC-1913062-1: a 900 B old entry vs a 500 B new entry + 450 B reference reports a 50 B increase in required reads", () => {
  const out = run(fixture(), "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.label, LABEL);
  assert.equal(r.status, "measured");
  assert.deepEqual(r.measured, { oldBytes: 900, newBytes: 950, changeBytes: 50 });
  assert.deepEqual(r.pairs, { measured: 1, unavailable: 0, unmatchedOld: 0, unmatchedNew: 0 });
  const text = run(fixture());
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /900 bytes before, 950 bytes after, change \+50 bytes over 1 paired tasks/);
  assert.doesNotMatch(text.stdout, /private|detail\.md|task-/);
});

test("AC-1913062-1: unmatched tasks stay out of the paired result", () => {
  const r = readPaths(sides(fixture((dir) => {
    put(dir, "old/logs/only-old.jsonl", log(read("alpha/SKILL.md")));
    put(dir, "new/logs/only-new.jsonl", log(read("alpha/SKILL.md"), read("alpha/references/detail.md")));
  })));
  assert.deepEqual(r.measured, { oldBytes: 900, newBytes: 950, changeBytes: 50 });
  assert.deepEqual(r.pairs, { measured: 1, unavailable: 0, unmatchedOld: 1, unmatchedNew: 1 });
});

test("AC-1913062-2: a pair missing an input (unpriced read) is unavailable and out of the measured denominator", () => {
  const r = readPaths(sides(fixture((dir) => {
    put(dir, "old/logs/t2.jsonl", log(read("alpha/SKILL.md")));
    put(dir, "new/logs/t2.jsonl", log(read("alpha/SKILL.md"), read("alpha/references/missing.md")));
  })));
  assert.deepEqual(r.measured, { oldBytes: 900, newBytes: 950, changeBytes: 50 });
  assert.deepEqual(r.pairs, { measured: 1, unavailable: 1, unmatchedOld: 0, unmatchedNew: 0 });
});

test("AC-1913062-2: with no observed pair the result is unavailable, not a zero change", () => {
  const dir = tmp("onrails-lean-readpaths-");
  put(dir, "old/skills/alpha/SKILL.md", "a".repeat(900));
  put(dir, "new/skills/alpha/SKILL.md", "a".repeat(500));
  put(dir, "old/logs/t.jsonl", log(read("alpha/SKILL.md")));
  put(dir, "new/logs/t.jsonl", log(read("alpha/SKILL.md"), read("alpha/references/detail.md")));
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.status, "unavailable");
  assert.equal(r.measured, null);
  assert.deepEqual(r.pairs, { measured: 0, unavailable: 1, unmatchedOld: 0, unmatchedNew: 0 });
  assert.match(format(r), /Required reads: unavailable/);
});

test("bad arguments or a missing folder exit 2", () => {
  const bad = spawnSync(process.execPath, [SCRIPT, "--json"], { encoding: "utf8", env: safeEnv() });
  assert.equal(bad.status, 2);
  const dir = fixture();
  const missing = spawnSync(process.execPath, [SCRIPT, "--old-skills", join(dir, "nope"), "--old-logs", join(dir, "old/logs"), "--new-skills", join(dir, "new/skills"), "--new-logs", join(dir, "new/logs")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
});
