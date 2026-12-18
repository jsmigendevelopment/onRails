// #2572: scripts/lean/skill-cost.mjs ranks skills by file loads × installed entry-file bytes. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, entryBytes, format, rankSkills } from "../../scripts/lean/skill-cost.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/skill-cost.mjs", import.meta.url));
const read = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${name}/SKILL.md` } }] } });

/** A skills folder with alpha (900-byte entry), beta (400-byte entry) and idle (no loads), and a log of Read calls. */
function fixture(alphaLoads, betaLoads) {
  const dir = tmp("onrails-lean-cost-");
  put(dir, "skills/alpha/SKILL.md", "a".repeat(900));
  put(dir, "skills/beta/SKILL.md", "b".repeat(400));
  put(dir, "skills/idle/SKILL.md", "c".repeat(50));
  const lines = [...Array(alphaLoads).fill(read("alpha")), ...Array(betaLoads).fill(read("beta")), "$ echo private-log-text"];
  put(dir, "logs/run.jsonl", `${lines.join("\n")}\n`);
  return dir;
}

const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });

test("AC-2572-1: a 400-byte entry loaded five times (2,000) ranks above a 900-byte entry loaded twice (1,800)", () => {
  const dir = fixture(2, 5);
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.label, LABEL);
  assert.deepEqual(report.rows, [
    { skill: "beta", loads: 5, bytes: 400, estimate: 2000, tokens: 500 },
    { skill: "alpha", loads: 2, bytes: 900, estimate: 1800, tokens: 450 },
    { skill: "idle", loads: 0, bytes: 50, estimate: 0, tokens: 0 },
  ]);
  assert.deepEqual(report.totals, { skills: 3, loads: 7, estimate: 3800, tokens: 950 });
});

test("AC-2572-1: one fewer beta load flips the ranking, so the result is not constant", () => {
  const report = JSON.parse(run(fixture(2, 4), "--json").stdout);
  assert.deepEqual(report.rows.map((r) => [r.skill, r.estimate]), [["alpha", 1800], ["beta", 1600], ["idle", 0]]);
});

test("the text report is labelled as an estimate and holds names and numbers only", () => {
  const out = run(fixture(2, 5));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Load-weighted estimate: .*Not startup context, not billed tokens\.$/m);
  assert.match(out.stdout, /^\| 1 \| beta \| 5 \| 400 \| 2000 \| 500 \|$/m);
  assert.match(out.stdout, /^Total: 3 skills, 7 loads, 3800 estimate bytes, ≈ 950 tokens\.$/m);
  assert.doesNotMatch(out.stdout, /private-log-text/);
});

test("a skill with no entry file counts zero bytes and ties sort by name", () => {
  const dir = tmp("onrails-lean-cost-");
  put(dir, "zeta/references/x.md", "x");
  put(dir, "eta/SKILL.md", "e");
  assert.deepEqual(entryBytes(dir, ["eta", "zeta"]), { eta: 1, zeta: 0 });
  const report = rankSkills({ zeta: { loads: 3 }, eta: { loads: 0 } }, { zeta: 0, eta: 1 });
  assert.deepEqual(report.rows.map((r) => r.skill), ["eta", "zeta"]);
  assert.match(format(report, 0), /^From 0 log files\./m);
});

test("bad arguments and a missing log path exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-cost-"), "absent")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
