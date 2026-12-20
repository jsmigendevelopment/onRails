// #3343 slice 2: the m1-days-load example runs the real load-pair.mjs on synthetic saved reports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/load-pair.mjs";
const DIR = "scripts/lean/examples/m1-days-load";
const BEFORE = `${DIR}/before.json`;
const AFTER = `${DIR}/after.json`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3343-2: two entry reads becoming one entry and one reference show -1 entry, +1 reference, 0 total", () => {
  const out = run("--json", "--skill", "ask", BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  // Independent expected result, worked out by hand from the example: day one reads ask/SKILL.md twice;
  // day two reads ask/SKILL.md once and one ask reference once.
  assert.deepEqual(JSON.parse(out.stdout), {
    files: { before: 1, after: 2 },
    skills: [{
      skill: "ask",
      before: { entry: 2, reference: 0, loads: 2 },
      after: { entry: 1, reference: 1, loads: 2 },
      change: { entry: -1, reference: 1, loads: 0 },
      reading: "moved to references",
      missing: [],
    }],
  });
});

test("AC-3343-2: the README's command prints the worked result saved in the example folder", () => {
  const out = run("--skill", "ask", BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^ask: entry 2 -> 1 \(-1\), reference 0 -> 1 \(\+1\), loads 2 -> 2 \(0\): moved to references$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --skill ask ${BEFORE} ${AFTER}`), "README holds the copyable command");
});

test("AC-3343-2: the example inputs are synthetic load-kinds reports whose entry and reference reads add up", () => {
  for (const file of [BEFORE, AFTER]) {
    const report = JSON.parse(readFileSync(`${REPO}/${file}`, "utf8"));
    assert.ok(Number.isSafeInteger(report.files) && report.files > 0, `${file} files`);
    for (const [name, row] of Object.entries(report.skills)) {
      assert.equal(row.entry + row.reference, row.loads, `${file} ${name}`);
    }
  }
});
