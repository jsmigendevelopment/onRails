// #3310 slice 5: the m1-start-hook example runs the real hook-cost.mjs on two synthetic roots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/hook-cost.mjs";
const DIR = "scripts/lean/examples/m1-start-hook";
const BEFORE = `${DIR}/before`;
const AFTER = `${DIR}/after`;
// Run from the repo root, exactly as the README's copyable commands do.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
const measure = (root) => {
  const out = run("--json", "--root", root);
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};
const bytes = (text) => Buffer.byteLength(text, "utf8");

// Independent expected result, worked out by hand from the text session-start.mjs prints around the excerpt.
const HEADER = "## Project state (from the session-start hook)";
const FOOTER = "For the full report (what merged, what's waiting, who else is working), use the `back` skill.";
const FIXED = bytes(`${HEADER}\n\n### docs/state.md\n`) + bytes(`\n\n${FOOTER}\n`);
const EXCERPT_BEFORE = bytes("# State\n\nGoal: ship v1.");
const EXCERPT_AFTER = bytes("# State\n\nGoal: ship v1. Owner: Ana.");

test("AC-3310-5: the worked counts are 162 fixed, 23 then 35 excerpt bytes", () => {
  assert.equal(FIXED, 162);
  assert.equal(EXCERPT_BEFORE, 23);
  assert.equal(EXCERPT_AFTER, 35);
});

test("AC-3310-5: a 12-byte ASCII state growth shows entirely in the excerpt, fixed overhead unchanged", () => {
  const before = measure(BEFORE);
  const after = measure(AFTER);
  assert.deepEqual(before.targets.map((t) => t.target), ["claude-code", "codex"]);
  for (const [i, b] of before.targets.entries()) {
    const a = after.targets[i];
    assert.equal(a.target, b.target);
    assert.equal(b.fixed.bytes, FIXED);
    assert.equal(a.fixed.bytes, FIXED, `${a.target}: fixed overhead unchanged`);
    assert.equal(b.excerpt.bytes, EXCERPT_BEFORE);
    assert.equal(a.excerpt.bytes, EXCERPT_AFTER);
    assert.equal(a.excerpt.bytes - b.excerpt.bytes, 12, `${a.target}: the excerpt carries the 12 bytes`);
    assert.equal(a.total.bytes - b.total.bytes, 12, `${a.target}: the total grows by the excerpt alone`);
    assert.equal(b.total.bytes, FIXED + EXCERPT_BEFORE);
  }
  assert.equal(after.totals.fixed.bytes - before.totals.fixed.bytes, 0);
  assert.equal(after.totals.excerpt.bytes - before.totals.excerpt.bytes, 24);
  assert.equal(after.totals.total.bytes - before.totals.total.bytes, 24);
});

test("AC-3310-5: the README's commands print the worked results saved in the example folder", () => {
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  for (const [root, file, row] of [
    [BEFORE, "expected-before.txt", "| claude-code | .claude/settings.json | 162 | 23 | 185 |"],
    [AFTER, "expected-after.txt", "| claude-code | .claude/settings.json | 162 | 35 | 197 |"],
  ]) {
    const out = run("--root", root);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/${file}`, "utf8"));
    assert.ok(out.stdout.split("\n").includes(row), `${file} holds ${row}`);
    assert.ok(readme.includes(`node ${SCRIPT} --root ${root}`), "README holds the copyable command");
  }
});

test("AC-3310-5: the inputs differ only by 12 ASCII bytes in docs/state.md, under the 30-line limit", () => {
  const b = readFileSync(`${REPO}/${BEFORE}/docs/state.md`, "utf8");
  const a = readFileSync(`${REPO}/${AFTER}/docs/state.md`, "utf8");
  assert.equal(statSync(`${REPO}/${AFTER}/docs/state.md`).size - statSync(`${REPO}/${BEFORE}/docs/state.md`).size, 12);
  assert.match(a, /^[\x00-\x7f]*$/);
  assert.ok(a.split("\n").length < 30);
  for (const cfg of [".claude/settings.json", ".codex/hooks.json"]) {
    assert.equal(readFileSync(`${REPO}/${AFTER}/${cfg}`, "utf8"), readFileSync(`${REPO}/${BEFORE}/${cfg}`, "utf8"));
  }
  assert.notEqual(a, b);
});
