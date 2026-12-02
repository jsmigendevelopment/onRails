import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  baseline, comparisonRepo, decision, git, inherited, linked, mainRef, mainSha, name, record, requireHelper,
  runComparison, runConcurrentComparisons, scripts,
} from "./fix-round-fixture.mjs";

const catalog = new Map([[name, "known failure on main"]]);

async function decide() {
  requireHelper();
  const { decideFixRound } = await import(new URL("fix-round.mjs", scripts));
  return (input, gate = catalog) => decideFixRound(input, gate, { currentMainSha: mainSha });
}

test("AC-1200-1: inherited reviewed, paired and exact gate failures cost zero and get main repair actions", async () => {
  const compare = await decide();
  const input = record(inherited);
  assert.deepEqual(compare(input), linked);
  assert.deepEqual(compare(input), linked, "the gate catalog is reusable");
  for (const source of ["reviewed", "paired"]) {
    assert.deepEqual(compare(record({
      ...inherited, repairIssue: undefined, baseline: { ...baseline, source },
    })), decision("open-repair", 0));
  }

  const repo = comparisonRepo();
  git(repo.dir, "update-ref", mainRef, repo.sha);
  assert.deepEqual(runComparison(repo.dir, repo.input), linked);
});

test("AC-1200-1: gate inheritance requires an exact test path, suite-qualified name and matching run identity", async () => {
  const compare = await decide();
  for (const overrides of [
    { testPath: undefined, testName: undefined }, { testPath: "other.test.mjs" }, { testName: "example" },
    { mainSha: "c".repeat(40) }, { name: "other check" }, { runner: "another runner" },
    { checkVersion: "v2" }, { inputs: "other inputs" }, { command: "another command" },
  ]) {
    assert.deepEqual(compare(record({ ...inherited, baseline: { ...baseline, ...overrides } })), decision("paired-rerun"), JSON.stringify(overrides));
  }
  assert.deepEqual(compare(record({ ...inherited, headSha: mainSha })), decision("paired-rerun"));
  assert.deepEqual(compare(record(inherited), new Map()), decision("paired-rerun"));
});

test("AC-1200-2: one gate baseline failure covers only one matching head occurrence", async () => {
  const compare = await decide();
  const input = record(inherited, { ...inherited, baseline: { ...baseline } });
  const expected = { rounds: 1, failures: [...linked.failures, { name, action: "fix" }] };
  assert.deepEqual(compare(input), expected);
  assert.deepEqual(compare(input), expected, "consuming a match is local to each batch");
});

test("AC-1200-2: passing main, introduced, worse and broken promises charge one round per batch", async () => {
  const compare = await decide();
  const paired = { ...baseline, source: "paired" };
  const cases = [
    { ...inherited, baseline: { ...paired, result: "pass", signature: undefined } },
    { ...inherited, baseline: paired, finding: "introduced" },
    { ...inherited, signature: "AssertionError: expected 1, got 3", finding: "worse" },
    { ...inherited, finding: "broken-promise" },
  ];
  for (const finding of cases) assert.deepEqual(compare(record(finding)), decision("fix", 1));
  const unresolved = { ...inherited, name: "another check", baseline: undefined };
  assert.deepEqual(compare(record(...cases, inherited, unresolved)), {
    rounds: 1,
    failures: [...cases.map(() => ({ name, action: "fix" })), ...linked.failures, { name: unresolved.name, action: "paired-rerun" }],
  });
  assert.deepEqual(compare(record(inherited, unresolved)), {
    rounds: null, failures: [...linked.failures, { name: unresolved.name, action: "paired-rerun" }],
  });
});

test("AC-1200-3: missing, denied, mismatched, flaky or unrefreshed evidence stays pending", async () => {
  const compare = await decide();
  const failures = [
    { ...inherited, baseline: undefined },
    { ...inherited, uncertain: true },
    ...[{ result: "denied" }, { signature: "different failure" }, { signature: undefined }]
      .map((fields) => ({ ...inherited, baseline: { ...baseline, ...fields } })),
  ];
  for (const failure of failures) {
    assert.deepEqual(compare(record(failure)), decision("paired-rerun"));
    assert.deepEqual(compare(record({ ...failure, pairedReruns: 1 })), decision("diagnose"));
  }

  const repo = comparisonRepo();
  git(repo.dir, "update-ref", mainRef, repo.sha);
  const failedRefresh = { ...repo.input, failures: [{ ...repo.input.failures[0], uncertain: true }] };
  assert.deepEqual(runComparison(repo.dir, failedRefresh), decision("paired-rerun"));
  assert.deepEqual(runComparison(repo.dir, failedRefresh), decision("diagnose"));
});

test("AC-1200-3: overlapping sweeps reserve one rerun per issue and failure across head changes", async () => {
  const { dir, sha, input } = comparisonRepo();
  git(dir, "update-ref", mainRef, sha);
  const failure = { ...input.failures[0], baseline: undefined };
  const unresolved = { ...input, failures: [failure] };
  const results = await runConcurrentComparisons(dir, unresolved);
  assert.deepEqual(results.map(({ failures }) => failures[0].action).sort(), ["diagnose", "paired-rerun"]);
  assert.ok(results.every(({ rounds }) => rounds === null));

  const headSha = "c".repeat(40);
  const newHead = { ...unresolved, headSha, failures: [{ ...failure, headSha }] };
  assert.deepEqual(runComparison(dir, newHead), decision("diagnose"));
  assert.deepEqual(runComparison(dir, { ...newHead, issue: 1201 }), decision("paired-rerun"));
  assert.deepEqual(runComparison(dir, { ...newHead, failures: [{ ...failure, name: "another check", headSha }] }), {
    rounds: null, failures: [{ name: "another check", action: "paired-rerun" }],
  });

  const pass = { ...input.failures[0].baseline, source: "paired", result: "pass", signature: undefined };
  assert.deepEqual(runComparison(dir, { ...newHead, failures: [{ ...failure, headSha, baseline: pass }] }), decision("fix", 1));
});

function coordinateSteps() {
  const skill = readFileSync(new URL("../SKILL.md", scripts), "utf8");
  const start = skill.indexOf("6. **Check each pull request");
  const merge = skill.indexOf("7. **Merge through one queue");
  return { step6: skill.slice(start, merge), step7: skill.slice(merge, skill.indexOf("\n8. **After the merge", merge)) };
}

test("AC-1200-4: step 6 refreshes origin before every decision, including after a paired rerun", () => {
  const { step6 } = coordinateSteps();
  const refresh = step6.indexOf("Run `git fetch origin <default>:refs/remotes/origin/<default>`");
  const decision = step6.indexOf("scripts/fix-round.mjs");
  assert.ok(refresh >= 0 && refresh < decision, "refresh precedes the helper");
  assert.match(step6, /before each fix decision, including after a paired rerun/i);
  assert.match(step6, /If the fetch fails or the refresh can't be verified, the comparison is inconclusive\. Set `uncertain: true` for every failure/);
  assert.match(step6, /`mainBranch` naming the compared branch/);
  assert.match(step6, /on clean main and the exact head under the same conditions and fences/);
});

test("AC-1200-4: step 6 dispatches only confirmed fixes and keeps inherited failures out of the merge decision", () => {
  const { step6, step7 } = coordinateSteps();
  assert.match(step6, /Send only findings marked `fix` to a fresh builder/);
  assert.match(step6, /Apply this filter to escalation rounds and splits too/);
  assert.match(step6, /Send a failure marked `diagnose` to diagnosis only/);
  assert.match(step6, /Skip the blocked failure on later sweeps until diagnosis supplies new evidence/);
  assert.match(step6, /An inherited failure never authorizes a merge/);
  assert.match(step6, /Merge only on a `Checks: pass @ <sha>` comment for the exact head/);
  assert.match(step7, /gh pr merge <n> --match-head-commit <sha>/);
  assert.match(step7, /has-records --pr <n> --sha <sha>/);
});

test("AC-1200-4: step 6 uses local main for comparisons only when origin is absent", () => {
  const { step6 } = coordinateSteps();
  assert.match(step6, /With no `origin` remote, compare against trusted local `main` and record its branch name and commit SHA/);
});

test("AC-1200-4: step 6 compares every triggering failure with main before a fix dispatch from any step", () => {
  const { step6 } = coordinateSteps();
  const comparison = "**Before every fix round, check each failure against main.** Apply this before dispatching a PR fix from any step.";
  assert.ok(step6.includes(comparison), "every triggering failure must be compared with main before any fix dispatch");
});
