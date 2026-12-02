import assert from "node:assert/strict";
import { closeSync, linkSync, openSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { findCommand } from "../src/system.mjs";
import { exists, fake, put, read, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const scripts = new URL("../../.agents/skills/coordinate/scripts/", import.meta.url);
const mainSha = "a".repeat(40);
const headSha = "b".repeat(40);
const testPath = "cli/test/example.test.mjs";
const testName = "suite > example";
const name = `${testPath} > ${testName}`;
const check = { name, runner: "node 22 on linux", checkVersion: "v1", inputs: "fixture v1", command: "node --test" };
const signature = "AssertionError: expected 1, got 2";
const baseline = { ...check, source: "gate", mainSha, result: "fail", signature, testPath, testName };
const inherited = { ...check, headSha, signature, baseline, repairIssue: "#1210" };
const record = (...failures) => ({ issue: 1200, mainSha, headSha, failures });

async function decide() {
  assert.ok(exists(fileURLToPath(scripts), "fix-round.mjs"), "the coordinator ships a round-charging helper");
  const { decideFixRound } = await import(new URL("fix-round.mjs", scripts));
  return (record, catalog) => decideFixRound(record, catalog, { currentMainSha: mainSha });
}

function git(dir, ...args) {
  const run = spawnSync("git", args, {
    cwd: dir, env: safeEnv({
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.test",
      GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.test",
    }), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function comparisonRepo() {
  const dir = tmp("onrails-fix-round-");
  git(dir, "init", "--initial-branch=main");
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  for (const file of ["fix-round.mjs", "gate-tests.mjs"]) {
    put(dir, `.agents/skills/coordinate/scripts/${file}`, readFileSync(new URL(file, scripts), "utf8"));
  }
  put(dir, ".agents/skills/coordinate/references/gate-baseline.json", JSON.stringify({ [name]: "known failure on main" }));
  return dir;
}

function comparisonCommit(dir, message, source, ref = "refs/heads/main", parent) {
  put(dir, testPath, source);
  git(dir, "add", "--", testPath);
  const sha = git(dir, "commit-tree", git(dir, "write-tree"), "-m", message, ...(parent ? ["-p", parent] : []));
  git(dir, "update-ref", ref, sha);
  return sha;
}

function runComparison(dir, input, env = safeEnv()) {
  put(dir, "record.json", JSON.stringify(input));
  const run = runRecordFile(dir, "record.json", env);
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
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

  const dir = comparisonRepo();
  const observed = comparisonCommit(dir, "current main", "throw new Error('main fails');");
  put(dir, "record.json", JSON.stringify({
    ...input, mainSha: observed, failures: [{ ...inherited, baseline: { ...baseline, mainSha: observed } }],
  }));
  const output = openSync(join(dir, "round.json"), "w");
  try {
    const run = spawnSync(process.execPath, [join(dir, ".agents/skills/coordinate/scripts/fix-round.mjs"), "record.json"], {
      cwd: dir, env: safeEnv(), stdio: ["ignore", output, "inherit"],
    });
    assert.ifError(run.error);
    assert.equal(run.status, 0);
  } finally {
    closeSync(output);
  }
  assert.deepEqual(JSON.parse(read(dir, "round.json")), expected);
});

test("AC-1200-1: replay after main advances from failing A to passing B requires a paired rerun", () => {
  const dir = comparisonRepo();
  const testSource = (actual) => `import { describe, it } from "node:test";
import assert from "node:assert/strict";
describe("suite", () => it("example", () => assert.equal(${actual}, 1)));
`;
  const testStatus = () => spawnSync(process.execPath, [testPath], {
    cwd: dir, env: safeEnv(), stdio: ["ignore", "ignore", "ignore"], timeout: 5000,
  }).status;
  const red = testSource(2);
  const shaA = comparisonCommit(dir, "failing main", red);
  const shaH = comparisonCommit(dir, "failing head", red, "refs/heads/pr", shaA);
  assert.equal(testStatus(), 1);
  const failure = { ...inherited, headSha: shaH, baseline: { ...baseline, mainSha: shaA } };
  const old = { ...record(failure), mainSha: shaA, headSha: shaH };
  assert.deepEqual(runComparison(dir, old), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });

  const shaB = comparisonCommit(dir, "passing main", testSource(1), "refs/heads/main", shaA);
  assert.notEqual(shaB, shaA);
  assert.equal(testStatus(), 0);
  assert.deepEqual(runComparison(dir, old), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  const passing = { ...baseline, source: "paired", mainSha: shaB, result: "pass", signature: undefined };
  assert.deepEqual(runComparison(dir, { ...old, mainSha: shaB, failures: [{ ...failure, baseline: passing }] }), {
    rounds: 1, failures: [{ name, action: "fix" }],
  });
});

function addUpstream(dir, mainSha) {
  const upstream = tmp("onrails-fix-round-upstream-");
  git(upstream, "init", "--initial-branch=stable");
  git(upstream, "fetch", "--no-tags", dir, "refs/heads/main:refs/heads/main");
  git(upstream, "update-ref", "refs/heads/stable", mainSha);
  git(dir, "remote", "add", "origin", upstream);
  return upstream;
}

test("AC-1200-1/2: a default branch switch before fetch uses the upstream HEAD from that fetch", unixOnly, () => {
  const dir = comparisonRepo();
  const shaA = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const upstream = addUpstream(dir, shaA);
  const shaB = comparisonCommit(upstream, "passing replacement", "process.exitCode = 0;", "refs/heads/replacement", shaA);
  const failure = { ...inherited, baseline: { ...baseline, mainSha: shaA } };
  const old = { ...record(failure), mainSha: shaA };
  assert.deepEqual(runComparison(dir, old), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });

  // Switch after any discovery command would have returned and before the real local fetch starts.
  fake(dir, "bin/git", `#!/bin/sh
if [ "$1" = "fetch" ]; then
  "$FIX_ROUND_GIT" -C "$FIX_ROUND_UPSTREAM" symbolic-ref HEAD refs/heads/replacement || exit 1
fi
exec "$FIX_ROUND_GIT" "$@"
`);
  const env = safeEnv({ FIX_ROUND_GIT: findCommand("git"), FIX_ROUND_UPSTREAM: upstream }, { bins: [join(dir, "bin")] });
  assert.deepEqual(runComparison(dir, old, env), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  assert.equal(git(upstream, "rev-parse", "HEAD"), shaB);
  assert.equal(git(upstream, "rev-parse", "refs/heads/stable"), shaA);
  const passing = { ...baseline, source: "paired", mainSha: shaB, result: "pass", signature: undefined };
  assert.deepEqual(runComparison(dir, { ...old, mainSha: shaB, failures: [{ ...failure, baseline: passing }] }), {
    rounds: 1, failures: [{ name, action: "fix" }],
  });
});

test("AC-1200-1/2: a stale local main cannot exempt a failure after the upstream default branch advances", () => {
  const dir = comparisonRepo();
  const shaA = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const upstream = addUpstream(dir, shaA);
  git(dir, "config", "fetch.prune", "true");
  git(dir, "config", "fetch.pruneTags", "true");
  git(dir, "config", "--add", "remote.origin.fetch", "+refs/heads/stable:refs/remotes/origin/also-stable");
  git(dir, "update-ref", "refs/remotes/origin/main", shaA);
  git(dir, "update-ref", "refs/remotes/origin/stable", shaA);
  git(dir, "update-ref", "refs/remotes/origin/retired", shaA);
  git(dir, "update-ref", "refs/tags/local-only", shaA);

  const failure = { ...inherited, baseline: { ...baseline, mainSha: shaA } };
  const old = { ...record(failure), mainSha: shaA };
  assert.deepEqual(runComparison(dir, old), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });

  const shaB = comparisonCommit(upstream, "passing upstream", "process.exitCode = 0;", "refs/heads/stable", shaA);
  git(upstream, "update-ref", "refs/tags/upstream-only", shaB);
  assert.deepEqual(runComparison(dir, old), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  const passing = { ...baseline, source: "paired", mainSha: shaB, result: "pass", signature: undefined };
  assert.deepEqual(runComparison(dir, { ...old, mainSha: shaB, failures: [{ ...failure, baseline: passing }] }), {
    rounds: 1, failures: [{ name, action: "fix" }],
  });
  assert.equal(git(dir, "rev-parse", "refs/heads/main"), shaA);
  assert.equal(git(dir, "rev-parse", "refs/remotes/origin/stable"), shaA);
  assert.equal(git(dir, "for-each-ref", "--format=%(refname)", "refs/onrails/fix-round"), "");
  assert.equal(git(dir, "for-each-ref", "--format=%(refname)", "refs/remotes/origin", "refs/tags"), [
    "refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/retired",
    "refs/remotes/origin/stable", "refs/tags/local-only",
  ].join("\n"));
});

test("AC-1200-3: a failed upstream fetch keeps a matching stale baseline inconclusive", () => {
  const dir = comparisonRepo();
  const shaA = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const upstream = addUpstream(dir, shaA);
  git(dir, "update-ref", "refs/remotes/origin/stable", shaA);
  const input = { ...record({ ...inherited, baseline: { ...baseline, mainSha: shaA } }), mainSha: shaA };
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });
  const shaB = comparisonCommit(upstream, "passing upstream", "process.exitCode = 0;", "refs/heads/stable", shaA);
  // A ref at the namespace root makes Git reject any child ref the helper tries to fetch into.
  git(dir, "update-ref", "refs/onrails/fix-round", shaA);

  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "diagnose" }],
  });
  const current = {
    ...input, issue: 1201, mainSha: shaB,
    failures: [{ ...inherited, baseline: { ...baseline, mainSha: shaB } }],
  };
  assert.deepEqual(runComparison(dir, current), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  assert.equal(git(dir, "rev-parse", "refs/onrails/fix-round"), shaA);
});

test("AC-1200-3: a missing upstream HEAD cannot resolve to a branch or tag named HEAD", () => {
  const dir = comparisonRepo();
  const sha = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const upstream = addUpstream(dir, sha);
  git(upstream, "update-ref", "refs/heads/HEAD", sha);
  git(upstream, "update-ref", "refs/tags/HEAD", sha);
  const failure = { ...inherited, baseline: { ...baseline, mainSha: sha } };
  const input = { ...record(failure), mainSha: sha };
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });

  git(upstream, "symbolic-ref", "HEAD", "refs/heads/missing");
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
});

test("AC-1200-3: conflicting, missing or duplicate default-branch advertisements require a paired rerun", unixOnly, () => {
  const dir = comparisonRepo();
  const shaA = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const upstream = addUpstream(dir, shaA);
  git(upstream, "symbolic-ref", "HEAD", "refs/heads/main");
  const shaB = comparisonCommit(upstream, "passing candidate", "process.exitCode = 0;", "refs/heads/main-extra", shaA);
  const target = "refs/heads/main";
  const packet = (row) => `12:00:00.000000 pkt-line.c:80           packet:        fetch< ${row}\n`;
  fake(dir, "bin/git", `#!/bin/sh
if [ "$1" = "fetch" ]; then
  "$FIX_ROUND_GIT" "$@" 3>/dev/null || exit 1
  exec cat advertisement >&3
fi
exec "$FIX_ROUND_GIT" "$@"
`);
  const env = safeEnv({ FIX_ROUND_GIT: findCommand("git") }, { bins: [join(dir, "bin")] });
  const failure = { ...inherited, baseline: { ...baseline, mainSha: shaA } };
  const headRow = `${shaA} HEAD symref-target:${target}`;
  put(dir, "advertisement", [headRow, `${shaA} ${target}`].map(packet).join(""));
  assert.deepEqual(runComparison(dir, { ...record(failure), mainSha: shaA }, env), {
    rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }],
  });
  for (const [index, branchRows] of [[`${shaB} ${target}`], [], [`${shaA} ${target}`, `${shaA} ${target}`]].entries()) {
    const rows = [headRow, `${shaB} ${target}-extra`, ...branchRows];
    put(dir, "advertisement", rows.map(packet).join(""));
    const input = { ...record(failure), issue: 1200 + index, mainSha: shaA };
    assert.deepEqual(runComparison(dir, input, env), {
      rounds: 0, failures: [{ name, action: "paired-rerun" }],
    }, `branch rows: ${JSON.stringify(branchRows)}`);
    assert.deepEqual(runComparison(dir, input, env), { rounds: 0, failures: [{ name, action: "diagnose" }] });
  }
});

test("AC-1200-3: a detached upstream HEAD cannot exempt a failure after main advances", () => {
  const dir = comparisonRepo();
  const red = "throw new Error('main fails');";
  const shaA = comparisonCommit(dir, "failing main", red);
  const shaH = comparisonCommit(dir, "failing head", red, "refs/heads/pr", shaA);
  const upstream = addUpstream(dir, shaA);
  const shaB = comparisonCommit(upstream, "passing main", "process.exitCode = 0;", "refs/heads/main", shaA);
  git(upstream, "update-ref", "--no-deref", "HEAD", shaA);
  assert.equal(git(upstream, "rev-parse", "HEAD"), shaA);
  assert.equal(git(upstream, "rev-parse", "refs/heads/main"), shaB);
  const failure = { ...inherited, headSha: shaH, baseline: { ...baseline, mainSha: shaA } };
  const input = { ...record(failure), mainSha: shaA, headSha: shaH };
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  assert.deepEqual(runComparison(dir, input), {
    rounds: 0, failures: [{ name, action: "diagnose" }],
  });
});

test("AC-1200-1: the gate catalog needs an exact test path, full name and matching main run", async () => {
  const decideFixRound = await decide();
  const catalog = new Map([[name, "known failure on main"]]);
  for (const fields of [
    { testPath: undefined, testName: undefined }, { testPath: "other.test.mjs" },
    { testName: "example" }, { inputs: undefined },
  ]) {
    assert.deepEqual(decideFixRound(record({ ...inherited, baseline: { ...baseline, ...fields } }), catalog), {
      rounds: 0, failures: [{ name, action: "paired-rerun" }],
    });
  }
});

test("AC-1200-1: a failed default-branch SHA lookup requires a paired rerun", () => {
  const dir = comparisonRepo();
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/missing");
  const sha = comparisonCommit(dir, "other branch", "process.exitCode = 0;", "refs/heads/other");
  const failure = { ...inherited, baseline: { ...baseline, mainSha: sha } };
  assert.deepEqual(runComparison(dir, { ...record(failure), mainSha: sha }), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
});

function runRecordFile(dir, file, env = safeEnv()) {
  const output = openSync(join(dir, "comparison.json"), "w");
  const errors = openSync(join(dir, "comparison.stderr"), "w");
  try {
    const run = spawnSync(process.execPath, [join(dir, ".agents/skills/coordinate/scripts/fix-round.mjs"), file], {
      cwd: dir, env, stdio: ["ignore", output, errors], timeout: 8000, killSignal: "SIGKILL",
    });
    return { ...run, stdout: read(dir, "comparison.json"), stderr: read(dir, "comparison.stderr") };
  } finally {
    closeSync(errors);
    closeSync(output);
  }
}

function assertRecordUsageError(dir, file) {
  const run = runRecordFile(dir, file);
  assert.ifError(run.error);
  assert.equal(run.status, 2, run.stdout || run.stderr);
  assert.equal(run.stdout, "");
  assert.ok(run.stderr);
  assert.ok(!exists(dir, ".onrails/fix-rounds"));
}

test("AC-1200-1: invalid UTF-8 signature bytes cannot become a matching failure", () => {
  const dir = comparisonRepo();
  const sha = comparisonCommit(dir, "failing main", "throw new Error('main fails');");
  const failure = {
    ...inherited, signature: "head byte", baseline: { ...baseline, mainSha: sha, signature: "main byte" },
  };
  const json = JSON.stringify({ ...record(failure), mainSha: sha });
  const [before, afterHead] = json.split("head byte");
  const [between, after] = afterHead.split("main byte");
  writeFileSync(join(dir, "record.json"), Buffer.concat([
    Buffer.from(before), Buffer.of(0xff), Buffer.from(between), Buffer.of(0xfe), Buffer.from(after),
  ]));
  assertRecordUsageError(dir, "record.json");
});

test("AC-1200-3: a FIFO and a link to it are rejected without waiting for a writer", unixOnly, () => {
  const dir = comparisonRepo();
  const fifo = spawnSync("mkfifo", ["record.fifo"], {
    cwd: dir, env: safeEnv(), encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 2000,
  });
  assert.ifError(fifo.error);
  assert.equal(fifo.status, 0, fifo.stderr);
  symlinkSync("record.fifo", join(dir, "record.json"));
  assertRecordUsageError(dir, "record.json");
  assertRecordUsageError(dir, "record.fifo");
});

test("AC-1200-3: a link to a regular comparison record is rejected", unixOnly, () => {
  const dir = comparisonRepo();
  put(dir, "regular.json", JSON.stringify(record(inherited)));
  symlinkSync("regular.json", join(dir, "record.json"));
  assertRecordUsageError(dir, "record.json");
  linkSync(join(dir, "regular.json"), join(dir, "hard.json"));
  assertRecordUsageError(dir, "hard.json");
});

test("AC-1200-3: the record limit is 1 MiB of bytes", () => {
  const dir = comparisonRepo();
  const json = JSON.stringify({ ...record(), note: "é" });
  const file = "record.json";
  // Pad valid JSON up to the limit with whitespace and then add one byte.
  const atLimit = json + " ".repeat(2 ** 20 - Buffer.byteLength(json));
  put(dir, file, atLimit);
  const run = runRecordFile(dir, file);
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { rounds: 0, failures: [] });
  put(dir, file, atLimit + " ");
  assertRecordUsageError(dir, file);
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

test("AC-1200-3: a new head with the same unresolved failure stays in diagnosis until new evidence", () => {
  const dir = comparisonRepo();
  const mainSha = comparisonCommit(dir, "main", "process.exitCode = 0;");
  const unresolved = { ...inherited, baseline: undefined };
  const first = {
    ...record({ ...unresolved, uncertain: true, pairedReruns: 1 }), mainSha,
  };
  const diagnosis = { rounds: 0, failures: [{ name, action: "diagnose" }] };
  assert.deepEqual(runComparison(dir, first), diagnosis);

  const newHead = "c".repeat(40);
  const sameFailure = { ...first, headSha: newHead, failures: [{ ...unresolved, headSha: newHead }] };
  assert.deepEqual(runComparison(dir, sameFailure), diagnosis);
  assert.deepEqual(runComparison(dir, { ...sameFailure, issue: 1201 }), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  const otherName = "other check";
  assert.deepEqual(runComparison(dir, { ...sameFailure, failures: [{ ...unresolved, name: otherName, headSha: newHead }] }), {
    rounds: 0, failures: [{ name: otherName, action: "paired-rerun" }],
  });

  const reviewedPass = { ...check, source: "reviewed", mainSha, result: "pass" };
  const fresh = { ...unresolved, headSha: newHead, baseline: reviewedPass };
  const confirmedName = "confirmed check";
  const confirmed = { ...fresh, name: confirmedName, baseline: { ...reviewedPass, name: confirmedName } };
  assert.deepEqual(runComparison(dir, { ...sameFailure, failures: [...sameFailure.failures, confirmed] }), {
    rounds: 1, failures: [{ name, action: "diagnose" }, { name: confirmedName, action: "fix" }],
  });
  assert.deepEqual(runComparison(dir, { ...sameFailure, failures: [fresh] }), {
    rounds: 1, failures: [{ name, action: "fix" }],
  });
});

test("AC-1200-3: requesting a paired rerun reserves it across heads and coordinator invocations", () => {
  const dir = comparisonRepo();
  const mainSha = comparisonCommit(dir, "main", "process.exitCode = 0;");
  const first = { ...record({ ...inherited, baseline: undefined }), mainSha };
  assert.deepEqual(runComparison(dir, first), {
    rounds: 0, failures: [{ name, action: "paired-rerun" }],
  });
  const newHead = "c".repeat(40);
  assert.deepEqual(runComparison(dir, {
    ...first, headSha: newHead, failures: [{ ...first.failures[0], headSha: newHead }],
  }), { rounds: 0, failures: [{ name, action: "diagnose" }] });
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

test("AC-1200-3: coordinator step 6 sends only confirmed fix findings to a builder", () => {
  const skill = readFileSync(new URL("../SKILL.md", scripts), "utf8");
  const step6 = skill.slice(skill.indexOf("6. **Check each pull request"), skill.indexOf("7. **Merge through one queue"));
  assert.match(step6, /Send only findings marked `fix` to a fresh builder, including in mixed batches\./);
  assert.match(step6, /Send a failure marked `diagnose` to diagnosis only\./);
  assert.match(step6, /Skip the blocked failure on later sweeps until diagnosis supplies new evidence\./);
  assert.doesNotMatch(step6, /A failure sends the findings back to a fresh builder/);
});

test("AC-1200-4: the coordinator compares with main before every fix round and keeps the merge gate", () => {
  const skill = readFileSync(new URL("../SKILL.md", scripts), "utf8");
  const step6 = skill.slice(skill.indexOf("6. **Check each pull request"), skill.indexOf("7. **Merge through one queue"));
  assert.match(step6, /Before every fix round, check each failure against main/);
  assert.match(step6, /An inherited failure never authorizes a merge\./);
  assert.match(step6, /`fix-round\.mjs\b/);
});
