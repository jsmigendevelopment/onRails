// #3998 slice 5: the m1-local-installed-sample example runs the real installed-sample.mjs on three synthetic saved
// context-size reports, one at the limit, one with a host two bytes over and one that omits a host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/installed-sample.mjs";
const DIR = "scripts/lean/examples/m1-local-installed-sample";
const INPUTS = ["p1.json", "p2.json", "p3.json"].map((f) => `${DIR}/${f}`);
// The M1 limit, copied from docs/lean-core.md rather than imported, so the expected result stays independent.
const LIMIT = 8958;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
const read = (path) => JSON.parse(readFileSync(join(REPO, path), "utf8"));

test("AC-12211139015-5: WHEN one pair is at 8958, one host is at 8960 and a third omits a host THEN 1 of 2 measured pass, the third is incomplete, 2 B largest excess", () => {
  const out = run("--json", ...INPUTS);
  // Exit 1: the report prints, but a project is incomplete.
  assert.equal(out.status, 1, out.stderr);
  // Independent expected result, worked out by hand: excess = max(0, bytes - 8958) over every host.
  // project 1: 8958/8958 -> within, 0. project 2: 8858/8960 -> over, codex +2. project 3: no codex -> unavailable.
  assert.deepEqual(JSON.parse(out.stdout), {
    limit: LIMIT,
    projects: 3,
    measured: 2,
    within: 1,
    over: 1,
    incomplete: 1,
    largestExcess: 2,
    rows: [
      { project: "project 1", status: "within", excess: 0, over: [] },
      { project: "project 2", status: "over", excess: 2, over: [{ target: "codex", toCut: 2 }] },
      { project: "project 3", status: "unavailable", excess: null, over: [], reason: "codex missing" },
    ],
  });
});

test("AC-12211139015-5: the incomplete project stays out of the pass rate though its one host is under the limit", () => {
  // Catches: including an incomplete project in the pass rate. Project 3's only host is well under the limit, so
  // counting it would read 2 of 3 within; the right reading is 1 of 2 measured.
  const third = read(INPUTS[2]);
  assert.deepEqual(third.targets.map((t) => [t.target, t.bytes]), [["claude-code", 7000]]);
  assert.ok(third.targets[0].bytes <= LIMIT);
  const result = JSON.parse(run("--json", ...INPUTS).stdout);
  assert.equal(`${result.within} of ${result.measured}`, "1 of 2");
  assert.notEqual(result.rows[2].status, "within");
  assert.equal(result.measured + result.incomplete, result.projects);
});

test("AC-12211139015-5: the README's command prints the worked result saved in the example folder", () => {
  const out = run(...INPUTS);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.stdout, readFileSync(join(REPO, DIR, "expected.txt"), "utf8"));
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} ${INPUTS.join(" ")}`), "README holds the copyable command");
  assert.ok(readme.includes(out.stdout.trimEnd()), "README shows the same output");
});

test("AC-12211139015-5: the inputs are synthetic context-size reports, each target the sum of its parts", () => {
  const sizes = INPUTS.map((f) => read(f).targets.map((t) => [t.target, t.bytes]));
  assert.deepEqual(sizes, [
    [["claude-code", 8958], ["codex", 8958]],
    [["claude-code", 8858], ["codex", 8960]],
    [["claude-code", 7000]],
  ]);
  for (const f of INPUTS) {
    for (const t of read(f).targets) {
      assert.deepEqual(t.parts.map((p) => p.part), ["instructions", "skills", "hook"]);
      assert.equal(t.bytes, t.parts.reduce((sum, p) => sum + p.bytes, 0));
      for (const p of t.parts) assert.match(p.source, /^synthetic /);
    }
  }
});

test("AC-12211139015-5: copied to a temporary root, the result is the same and names no path", () => {
  const root = tmp("onrails-m1-installed-sample-");
  const copies = INPUTS.map((f, i) => {
    const to = join(root, `saved-${i + 1}.json`);
    copyFileSync(join(REPO, f), to);
    return to;
  });
  const out = spawnSync(process.execPath, [join(REPO, SCRIPT), ...copies], { cwd: root, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.stdout, readFileSync(join(REPO, DIR, "expected.txt"), "utf8"));
  assert.equal(out.stdout.includes(root), false);
  assert.doesNotMatch(out.stdout, /saved-\d\.json/);
});
