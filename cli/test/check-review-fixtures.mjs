import assert from "node:assert/strict";
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { toLine } from "../src/insights-record.mjs";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const SKILL = ".agents/skills/pr-review/SKILL.md";
export const SCRIPT = ".agents/skills/pr-review/scripts/check-review.mjs";
export const SHA = "c".repeat(40);
export const PR = 40;
export const LIMIT = 64 * 1024;

export const FIRST = {
  number: 1, kind: "must fix", category: "regression", location: "app.mjs:14",
  expected: "Main returns 200.", actual: "Head returns 500.", evidence: "Same request on both revisions.",
};
export const SECOND = {
  number: 2, kind: "must fix", category: "ac-without-test", location: "AC-1177-2",
  expected: "The test fails on a broken result.", actual: "It still passes.", evidence: "It only checks exit status.",
};
export const NICE = { ...FIRST, kind: "nice to have", category: undefined, issue: 123 };
export const STOP = { ...FIRST, kind: "mandatory stop", category: undefined, evidence: "Required guard failed." };

export const header = (verdict, sha = SHA) =>
  `Code review: ${verdict === "pass" ? "approve" : "request changes"} @ ${sha}\nNeeds the person: no.\n`;
export const block = (findings) => ["```findings", JSON.stringify(findings, null, 2), "```"].join("\n");
export const footer = (overrides = {}) => toLine({
  v: 1, kind: "review", at: "2026-11-27T14:32:00.000Z", pr: PR, sha: SHA, round: 1,
  verdict: "pass", must: 0, nice: 0, model: "unknown", effort: "unknown", ...overrides,
});
export function draft(findings, { verdict = "pass", must = 0, nice = 0 } = {}) {
  return [header(verdict), block(findings), footer({ verdict, must, nice }), ""].join("\n");
}

export function check(input, {
  cwd = ROOT, path = resolve(ROOT, SCRIPT), sha = SHA, pr = PR, args = ["--sha", sha, "--pr", String(pr)], env = safeEnv(), fd,
} = {}) {
  assert.ok(existsSync(resolve(cwd, path)), `checker absent at ${resolve(cwd, path)}`);
  const dir = tmp("review-io-");
  const inputFile = join(dir, "stdin");
  const stdout = join(dir, "stdout");
  const stderr = join(dir, "stderr");
  writeFileSync(inputFile, input ?? "");
  const stdinFd = fd ?? openSync(inputFile, "r");
  const stdoutFd = openSync(stdout, "w");
  const stderrFd = openSync(stderr, "w");
  try {
    const result = spawnSync(process.execPath, [path, ...args], {
      cwd, env, stdio: [stdinFd, stdoutFd, stderrFd], timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, stdout: readFileSync(stdout, "utf8"), stderr: readFileSync(stderr, "utf8") };
  } finally {
    if (fd === undefined) closeSync(stdinFd);
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }
}

export function passes(result, sha = SHA) {
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(sha));
}

export function fails(result, message) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, message);
}
