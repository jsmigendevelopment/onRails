// #3310 slice 1: the m1-start-gap example runs the real m1-remaining.mjs on one synthetic context-size report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/m1-remaining.mjs";
const DIR = "scripts/lean/examples/m1-start-gap";
const REPORT = `${DIR}/report.json`;
// The M1 limit, copied from docs/lean-core.md rather than imported, so the expected result stays independent.
const LIMIT = 8958;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3310-1: one target at 8958 bytes and its peer at 8960 show zero and two bytes remaining respectively", () => {
  const out = run("--json", REPORT);
  assert.equal(out.status, 0, out.stderr);
  // Independent expected result, worked out by hand: to cut = max(0, bytes - 8958).
  // claude-code 8958 -> 0, passes; codex 8960 -> 2, fails.
  assert.deepEqual(JSON.parse(out.stdout), {
    limit: LIMIT,
    complete: true,
    allPass: false,
    targets: [
      { target: "claude-code", status: "pass", bytes: 8958, limit: LIMIT, toCut: 0, passes: true },
      { target: "codex", status: "fail", bytes: 8960, limit: LIMIT, toCut: 2, passes: false },
    ],
  });
});

test("AC-3310-1: the README's command prints the worked result saved in the example folder", () => {
  const out = run(REPORT);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\s+8958\s+8958\s+0\s+PASS\s+claude-code$/m);
  assert.match(out.stdout, /^\s+8960\s+8958\s+2\s+FAIL\s+codex$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} ${REPORT}`), "README holds the copyable command");
});

test("AC-3310-1: the example input has both targets, 8958 and 8960 bytes, each the sum of its parts", () => {
  const report = JSON.parse(readFileSync(`${REPO}/${REPORT}`, "utf8"));
  assert.deepEqual(report.targets.map((t) => [t.target, t.bytes]), [["claude-code", 8958], ["codex", 8960]]);
  for (const t of report.targets) {
    assert.deepEqual(t.parts.map((p) => p.part), ["instructions", "skills", "hook"]);
    assert.equal(t.bytes, t.parts.reduce((sum, p) => sum + p.bytes, 0));
  }
});
