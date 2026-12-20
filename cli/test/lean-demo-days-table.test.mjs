// #3343 slice 5 (M1), AC-3343-5: one saved usage report with a kept skill invoked twice, a second kept skill at an
// explicit zero and a third with no row. The example in scripts/lean/examples/m1-days-table/ is run through the real CLI,
// scripts/lean/usage-classification.mjs. The expected result is worked out here from the example's own table with a
// separate reader, never from the CLI's parser: build is observed, qa is zero and retro is missing, never zero.
// Synthetic inputs only; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "scripts/lean/usage-classification.mjs");
const DIR = "scripts/lean/examples/m1-days-table";
const FILES = ["rows.json", "usage.md"].map((f) => `${DIR}/${f}`);

/** Independent reader: skill rows between the usage markers, as name -> [invocations, loads]. */
function table(rel) {
  const text = readFileSync(join(REPO, rel), "utf8");
  const section = text.split("<!-- usage:start -->")[1].split("<!-- usage:end -->")[0];
  const skills = section.split("### Rules")[0];
  const rows = new Map();
  for (const line of skills.split("\n")) {
    const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
    if (cells.length === 3 && /^\d+$/.test(cells[1])) rows.set(cells[0], cells.slice(1).map(Number));
  }
  return rows;
}

/** Independent rule: no row is missing, a row above zero is observed, a row at zero is zero. */
const classify = (row) => (!row ? "missing" : row[0] + row[1] > 0 ? "observed" : "zero");

function run(...args) {
  const out = spawnSync(process.execPath, [CLI, ...args, ...FILES], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

const kept = () => JSON.parse(readFileSync(join(REPO, FILES[0]), "utf8")).rows.filter((r) => r.decision === "keep").map((r) => r.name);

test("AC-3343-5: the example's inputs are the case: build invoked twice, qa at an explicit zero, retro with no row", () => {
  assert.deepEqual(kept(), ["build", "qa", "retro"]);
  const usage = table(FILES[1]);
  assert.deepEqual(usage.get("build"), [2, 0]);
  assert.deepEqual(usage.get("qa"), [0, 0], "qa is counted at an explicit zero");
  assert.ok(!usage.has("retro"), "retro has no row");
});

test("AC-3343-5: the real CLI distinguishes observed, zero and missing evidence for the three kept skills", () => {
  const usage = table(FILES[1]);
  const expected = kept().map((skill) => {
    const row = usage.get(skill);
    return { skill, decision: "keep", evidence: classify(row), invocations: row ? row[0] : null, loads: row ? row[1] : null };
  });
  assert.deepEqual(expected.map((r) => r.evidence), ["observed", "zero", "missing"]);
  const report = JSON.parse(run("--json"));
  assert.deepEqual(report.rows, expected);
  const retro = report.rows.find((r) => r.skill === "retro");
  assert.equal(retro.invocations, null, "a missing row is never read as zero");
  assert.deepEqual(report.groups.keep, { skills: 3, observed: 1, zero: 1, missing: 1, invocations: 2, loads: 0 });
  for (const d of ["enforce", "cut"]) assert.equal(report.groups[d].skills, 0);
  assert.deepEqual(report.total, report.groups.keep);
});

test("AC-3343-5: the README's command and worked result match the real CLI output", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/usage-classification.mjs ${FILES.join(" ")}`), "the copyable command names the example files");
  const worked = /## Worked result\n\n```text\n([\s\S]*?)```/.exec(readme);
  assert.ok(worked, "the README holds a worked result");
  const out = run();
  assert.equal(out, worked[1]);
  assert.match(out, /^skill build: keep, evidence observed, invocations 2, loads 0$/m);
  assert.match(out, /^skill qa: keep, evidence zero, invocations 0, loads 0$/m);
  assert.match(out, /^skill retro: keep, evidence missing$/m);
});
