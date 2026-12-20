// #3343 slice 1: the m1-days-reach example runs the real reach-pair.mjs on synthetic saved reports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/reach-pair.mjs";
const DIR = "scripts/lean/examples/m1-days-reach";
const DAY1 = `${DIR}/day1.json`;
const DAY2 = `${DIR}/day2.json`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });

test("AC-3343-1: two of four sessions, then two of eight, show reach falling from one half to one quarter", () => {
  const out = run("--json", "--skill", "build", DAY1, DAY2);
  assert.equal(out.status, 0, out.stderr);
  // Independent expected result, worked out by hand from the example: build is used in 2 of 4 sessions on day one
  // (1/2 = 50%) and in 2 of 8 on day two (1/4 = 25%), so the share drops 25 points while the count stays at 2.
  assert.deepEqual(JSON.parse(out.stdout), {
    sessions: { first: 4, second: 8 },
    skills: [{
      skill: "build",
      first: { reached: 2, of: 4, share: 50 },
      second: { reached: 2, of: 8, share: 25 },
      change: { reached: 0, share: -25 },
      reading: "smaller share",
      missing: [],
    }],
  });
});

test("AC-3343-1: the README's command prints the worked result saved in the example folder", () => {
  const out = run("--skill", "build", DAY1, DAY2);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^build: 2\/4 \(50%\) -> 2\/8 \(25%\): -25 points, reached 2 -> 2 \(0\)$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} --skill build ${DAY1} ${DAY2}`), "README holds the copyable command");
});

test("AC-3343-1: the example inputs are synthetic session-reach reports on unequal days with the same active count", () => {
  const [one, two] = [DAY1, DAY2].map((file) => JSON.parse(readFileSync(`${REPO}/${file}`, "utf8")));
  assert.equal(one.sessions, 4);
  assert.equal(two.sessions, 8);
  assert.equal(one.skills.build.sessions, two.skills.build.sessions);
  for (const report of [one, two]) {
    for (const [name, row] of Object.entries(report.skills)) {
      assert.ok(row.sessions <= report.sessions, `${name} reaches no more sessions than were observed`);
    }
  }
});
