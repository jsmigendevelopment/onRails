import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "./child.mjs";
import { exists, put, read, safeEnv, tmp } from "./helpers.mjs";

export const scripts = new URL("../../.agents/skills/coordinate/scripts/", import.meta.url);
const scriptPath = ".agents/skills/coordinate/scripts/fix-round.mjs";
export const mainSha = "a".repeat(40);
export const headSha = "b".repeat(40);
export const testPath = "cli/test/example.test.mjs";
export const testName = "suite > example";
export const name = `${testPath} > ${testName}`;
const check = { name, runner: "node 22 on linux", checkVersion: "v1", inputs: "fixture v1", command: "node --test" };
const signature = "AssertionError: expected 1, got 2";
export const baseline = { ...check, source: "gate", mainSha, result: "fail", signature, testPath, testName };
export const inherited = { ...check, headSha, signature, baseline, repairIssue: "#1210" };
export const record = (...failures) => ({ issue: 1200, mainSha, headSha, failures });
export const mainRef = "refs/remotes/origin/main";
export const defaultRef = "refs/remotes/origin/HEAD";
export const decision = (action, rounds = null) => ({ rounds, failures: [{ name, action }] });
export const linked = { rounds: 0, failures: [{ name, action: "link-repair", repairIssue: "#1210" }] };

export function requireHelper() {
  assert.ok(exists(fileURLToPath(scripts), "fix-round.mjs"), "the coordinator ships a round-charging helper");
}

export function git(dir, ...args) {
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

export function fixtureCommit(dir, message, parent) {
  put(dir, testPath, message);
  git(dir, "add", "--", testPath);
  return git(dir, "commit-tree", git(dir, "write-tree"), "-m", message, ...(parent ? ["-p", parent] : []));
}

export function comparisonRepo({ origin = true, mainMessage = "failing main" } = {}) {
  requireHelper();
  const dir = tmp("onrails fix round ");
  git(dir, "init", "--initial-branch=main");
  if (origin) git(dir, "remote", "add", "origin", "fixture-origin");
  const sha = fixtureCommit(dir, mainMessage);
  git(dir, "update-ref", "refs/heads/main", sha);
  for (const file of ["fix-round.mjs", "gate-tests.mjs"]) {
    put(dir, `.agents/skills/coordinate/scripts/${file}`, readFileSync(new URL(file, scripts), "utf8"));
  }
  put(dir, ".agents/skills/coordinate/references/gate-baseline.json", JSON.stringify({ [name]: "known failure on main" }));
  const input = { ...record({ ...inherited, baseline: { ...baseline, mainSha: sha } }), mainSha: sha };
  return { dir, sha, input };
}

export function runRecordFile(dir, file, { env = safeEnv(), cwd = dir } = {}) {
  const output = openSync(join(dir, "round.stdout"), "w");
  const errors = openSync(join(dir, "round.stderr"), "w");
  try {
    const run = spawnSync(process.execPath, [join(dir, scriptPath), file], {
      cwd, env, stdio: ["ignore", output, errors], timeout: 8000, killSignal: "SIGKILL",
    });
    return { ...run, stdout: read(dir, "round.stdout"), stderr: read(dir, "round.stderr") };
  } finally {
    closeSync(errors);
    closeSync(output);
  }
}

export function runComparison(dir, input, options) {
  const file = join(dir, "comparison record.json");
  put(dir, "comparison record.json", JSON.stringify(input));
  const run = runRecordFile(dir, file, options);
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

export function runConcurrentComparisons(dir, input) {
  const file = join(dir, "concurrent record.json");
  put(dir, "concurrent record.json", JSON.stringify(input));
  const run = (index) => new Promise((resolve, reject) => {
    const stdout = join(dir, `concurrent-${index}.json`);
    const stderr = join(dir, `concurrent-${index}.stderr`);
    const output = openSync(stdout, "w");
    const errors = openSync(stderr, "w");
    let child;
    try {
      child = spawn(process.execPath, [join(dir, scriptPath), file], {
        cwd: dir, env: safeEnv(), stdio: ["ignore", output, errors], timeout: 8000, killSignal: "SIGKILL",
      });
    } finally {
      closeSync(errors);
      closeSync(output);
    }
    child.on("error", reject);
    child.on("close", (status) => {
      if (status !== 0) reject(new Error(`comparison exited ${status}: ${readFileSync(stderr, "utf8")}`));
      else resolve(readFileSync(stdout, "utf8"));
    });
  });
  return Promise.all([run(1), run(2)]).then((results) => results.map((stdout) => JSON.parse(stdout)));
}
