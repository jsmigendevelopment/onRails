import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { exists, put, read, safeEnv, tmp } from "./helpers.mjs";

const scripts = new URL("../../.agents/skills/coordinate/scripts/", import.meta.url);
const mainSha = "a".repeat(40);
const headSha = "b".repeat(40);
const name = "cli/test/example.test.mjs > suite > example";
const check = { name, runner: "node 22 on linux", checkVersion: "v1", inputs: "fixture v1", command: "node --test" };
const signature = "AssertionError: expected 1, got 2";
const baseline = { ...check, source: "gate", mainSha, result: "fail", signature };
const inherited = { ...check, headSha, signature, baseline, repairIssue: "#1210" };
const record = (...failures) => ({ mainSha, headSha, failures });

async function decide() {
  assert.ok(exists(fileURLToPath(scripts), "fix-round.mjs"), "the coordinator ships a round-charging helper");
  return (await import(new URL("fix-round.mjs", scripts))).decideFixRound;
}

test("AC-1200-1: an inherited failure costs zero rounds and links the main repair issue", async () => {
  const decideFixRound = await decide();
  const catalog = new Map([[name, "known failure on main"]]);
  const input = record(inherited);
  const expected = { rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }] };
  assert.deepEqual(decideFixRound(input, catalog), expected);
  assert.deepEqual(decideFixRound(input, catalog), expected, "a round decision leaves the baseline available");
  assert.deepEqual(decideFixRound(record({
    ...inherited, repairIssue: undefined, baseline: { ...baseline, source: "reviewed" },
  })), { rounds: 0, failures: [{ name, action: "open-repair" }] });

  const dir = tmp("onrails-fix-round-");
  for (const file of ["fix-round.mjs", "gate-tests.mjs"]) {
    put(dir, `scripts/${file}`, readFileSync(new URL(file, scripts), "utf8"));
  }
  put(dir, "references/gate-baseline.json", JSON.stringify(Object.fromEntries(catalog)));
  put(dir, "record.json", JSON.stringify(input));
  const output = openSync(join(dir, "round.json"), "w");
  try {
    const run = spawnSync(process.execPath, [join(dir, "scripts/fix-round.mjs"), "record.json"], {
      cwd: dir, env: safeEnv(), stdio: ["ignore", output, "inherit"],
    });
    assert.ifError(run.error);
    assert.equal(run.status, 0);
  } finally {
    closeSync(output);
  }
  assert.deepEqual(JSON.parse(read(dir, "round.json")), expected);
});

test("AC-1200-3: inconclusive comparisons cost zero rounds and allow one paired rerun", async () => {
  const decideFixRound = await decide();
  const catalog = new Map([[name, "known failure on main"]]);
  const nameOnly = { ...inherited, baseline: undefined };
  const staleBaselines = [
    { mainSha: "c".repeat(40) }, { runner: "another runner" }, { checkVersion: "v2" }, { inputs: "other inputs" },
    { command: "another command" }, { name: "another.test.mjs > suite > example" },
    { signature: "different failure" }, { signature: undefined }, { result: "denied" },
  ].map((overrides) => ({ ...inherited, baseline: { ...baseline, ...overrides } }));
  const uncertain = { ...inherited, uncertain: true };
  const staleHead = { ...inherited, headSha: mainSha };
  for (const failure of [nameOnly, ...staleBaselines, uncertain, staleHead]) {
    assert.deepEqual(decideFixRound(record(failure), catalog), {
      rounds: 0, failures: [{ name, action: "paired-rerun" }],
    });
    assert.deepEqual(decideFixRound(record({ ...failure, pairedReruns: 1 }), catalog), {
      rounds: 0, failures: [{ name, action: "diagnose" }],
    });
  }
  assert.deepEqual(decideFixRound(record(inherited)), { rounds: 0, failures: [{ name, action: "paired-rerun" }] });
});

test("AC-1200-2: a new, worse or broken-promise failure costs one round even in a mixed batch", async () => {
  const decideFixRound = await decide();
  const catalog = new Map([[name, "known failure on main"]]);
  const checkOnMain = { ...baseline, source: "paired" };
  const newFailure = { ...inherited, baseline: { ...checkOnMain, result: "pass", signature: undefined } };
  const worse = { ...inherited, signature: "AssertionError: expected 1, got 3", finding: "worse" };
  const brokenPromise = { ...inherited, finding: "broken-promise" };
  const fix = { name, action: "fix" };
  assert.deepEqual(decideFixRound(record(newFailure), catalog), { rounds: 1, failures: [fix] });
  assert.deepEqual(decideFixRound(record(newFailure, worse, brokenPromise, inherited), catalog), {
    rounds: 1, failures: [fix, fix, fix, { name, action: "link-repair", repairIssue: "#1210" }],
  });
});

test("AC-1200-4: the coordinator compares with main before every fix round and keeps the merge gate", () => {
  const skill = readFileSync(new URL("../SKILL.md", scripts), "utf8");
  const step6 = skill.slice(skill.indexOf("6. **Check each pull request"), skill.indexOf("7. **Merge through one queue"));
  assert.match(step6, /Before every fix round, check each failure against main/);
  assert.match(step6, /An inherited failure never authorizes a merge\./);
  assert.match(step6, /`fix-round\.mjs\b/);
});
