// #3343 slice 4 (M1), AC-3343-4: a kept skill with two invocations in the first usage report and an explicit zero in the
// second, beside a kept peer that has no second row. The example in scripts/lean/examples/m1-days-usage/ is run through
// the real CLI, scripts/lean/usage-pair.mjs. The expected result is worked out here from the example's own tables with a
// separate reader, never from the CLI's parser: build drops by two, qa is unmeasured, and the raw totals (3 to 0) are not
// read as the change. Synthetic inputs only; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "scripts/lean/usage-pair.mjs");
const DIR = "scripts/lean/examples/m1-days-usage";
const FILES = ["rows.json", "day-one.md", "day-two.md"].map((f) => `${DIR}/${f}`);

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

function run(...args) {
  const out = spawnSync(process.execPath, [CLI, ...args, ...FILES], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3343-4: the example's inputs are the case: 2 then an explicit zero for build, no second row for qa", () => {
  const kept = JSON.parse(readFileSync(join(REPO, FILES[0]), "utf8")).rows.filter((r) => r.decision === "keep").map((r) => r.name);
  assert.deepEqual(kept, ["build", "qa"]);
  const one = table(FILES[1]);
  const two = table(FILES[2]);
  assert.deepEqual(one.get("build"), [2, 0]);
  assert.deepEqual(two.get("build"), [0, 0], "day two counts build at an explicit zero");
  assert.ok(one.has("qa"), "qa is counted on day one");
  assert.ok(!two.has("qa"), "qa has no row on day two");
});

test("AC-3343-4: the real CLI shows a drop of two for build only and marks qa unmeasured", () => {
  const one = table(FILES[1]);
  const two = table(FILES[2]);
  const [b1, l1] = one.get("build");
  const [b2, l2] = two.get("build");
  const report = JSON.parse(run("--json"));
  const build = report.rows.find((r) => r.skill === "build");
  const qa = report.rows.find((r) => r.skill === "qa");
  assert.deepEqual(build.before, { evidence: "observed", invocations: b1, loads: l1 });
  assert.deepEqual(build.after, { evidence: "zero", invocations: b2, loads: l2 });
  assert.deepEqual(build.change, { invocations: b2 - b1, loads: l2 - l1 });
  assert.equal(build.change.invocations, -2);
  assert.equal(qa.before.evidence, "observed");
  assert.deepEqual(qa.after, { evidence: "missing" });
  assert.equal(qa.change, null, "a missing row is never read as zero");
  assert.deepEqual(report.compared, { skills: 1, of: 2, invocations: -2, loads: 0 });
  assert.deepEqual(report.missing, [{ skill: "qa", sides: ["after"] }]);
  const raw = [...one.values()].reduce((n, [i]) => n + i, 0) - [...two.values()].reduce((n, [i]) => n + i, 0);
  assert.equal(raw, 3, "the raw totals fall by three");
  assert.notEqual(report.compared.invocations, -raw, "the compared change is not the raw total difference");
});

test("AC-3343-4: the README's command and worked result match the real CLI output", () => {
  const readme = readFileSync(join(REPO, DIR, "README.md"), "utf8");
  assert.ok(readme.includes(`node scripts/lean/usage-pair.mjs ${FILES.join(" ")}`), "the copyable command names the example files");
  const worked = /## Worked result\n\n```text\n([\s\S]*?)```/.exec(readme);
  assert.ok(worked, "the README holds a worked result");
  const out = run();
  assert.equal(out, worked[1]);
  assert.match(out, /^skill build: .*change invocations -2, loads 0$/m);
  assert.match(out, /^skill qa: .*after evidence missing; change unmeasured$/m);
});
