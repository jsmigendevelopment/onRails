#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBaseline } from "./gate-tests.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CHECK = ["name", "runner", "checkVersion", "inputs", "command"];
const MAX_RECORD_BYTES = 1 << 20;
const RECORD_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const checkout = fileURLToPath(new URL("../../../../", import.meta.url));
const hasText = (value) => typeof value === "string" && value.trim().length > 0;

function readMainSha() {
  // Ignore inherited Git overrides so a hook or a head's environment cannot redirect the lookup.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_TERMINAL_PROMPT = "0";
  const git = (args) => spawnSync("git", args, {
    cwd: checkout, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000, killSignal: "SIGKILL",
  });
  const remotes = git(["remote"]);
  if (remotes.status !== 0) return undefined;

  if (remotes.stdout.split(/\r?\n/).includes("origin")) {
    // A private ref ties the lookup to this fetch even when other comparisons run at the same time.
    const ref = `refs/onrails/fix-round/${randomUUID()}`;
    try {
      // Exclude branches and tags named HEAD that Git can match when the remote HEAD is missing.
      const fetched = git([
        "fetch", "--no-tags", "--no-prune", "--no-prune-tags", "--no-recurse-submodules",
        "--no-auto-maintenance", "--no-write-fetch-head", "--refmap=", "origin", `+HEAD:${ref}`, "^refs/*",
      ]);
      if (fetched.error || fetched.status !== 0) return undefined;
      const tip = git(["show-ref", "--verify", "--hash", "--", ref]);
      const sha = tip.stdout?.trim();
      if (tip.status !== 0 || !SHA.test(sha)) return undefined;
      const object = git(["cat-file", "-t", sha]);
      return object.status === 0 && object.stdout.trim() === "commit" ? sha : undefined;
    } finally {
      git(["update-ref", "--no-deref", "-d", ref]);
    }
  }
  const tip = git(["rev-parse", "--verify", "--end-of-options", "refs/heads/main^{commit}"]);
  const sha = tip.stdout?.trim();
  return tip.status === 0 && SHA.test(sha) ? sha : undefined;
}

function readRecord(file) {
  const entry = lstatSync(file);
  if (!entry.isFile() || entry.nlink !== 1) throw new Error("expected a regular record file with no links");
  const fd = openSync(file, RECORD_FLAGS);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== entry.dev || stat.ino !== entry.ino) {
      throw new Error("expected a regular record file with no links");
    }
    if (stat.size > MAX_RECORD_BYTES) throw new Error("comparison record exceeds 1 MiB");
    // Read one extra byte so a file that grows after fstat still has a strict limit.
    const bytes = Buffer.alloc(MAX_RECORD_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_RECORD_BYTES) throw new Error("comparison record exceeds 1 MiB");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length)));
  } finally {
    closeSync(fd);
  }
}

function matchesGate(failure, gateBaseline) {
  const { name, baseline } = failure;
  const { testPath, testName, result } = baseline;
  return result === "fail" && hasText(testPath) && hasText(testName) &&
    name === `${testPath} > ${testName}` && Boolean(gateBaseline.get(name));
}

function matchesBaseline({ mainSha, headSha }, failure, gateBaseline) {
  const { baseline, signature } = failure;
  if (failure.uncertain || !baseline || !hasText(signature)) return false;
  if (baseline.mainSha !== mainSha || failure.headSha !== headSha) return false;
  if (!CHECK.every((key) => hasText(failure[key]) && failure[key] === baseline[key])) return false;
  return baseline.source === "reviewed" || baseline.source === "paired" ||
    (baseline.source === "gate" && matchesGate(failure, gateBaseline));
}

function compare(record, failure, gateBaseline, { currentMainSha, reserveRerun }) {
  const { baseline, name, signature, repairIssue } = failure;
  if (record.mainSha === currentMainSha && matchesBaseline(record, failure, gateBaseline)) {
    if (baseline.result === "pass") return { name, action: "fix" };
    if (baseline.result === "fail" && hasText(baseline.signature)) {
      if (["introduced", "worse", "broken-promise"].includes(failure.finding)) return { name, action: "fix" };
      if (baseline.signature === signature) {
        return hasText(repairIssue) ? { name, action: "link-repair", repairIssue } : { name, action: "open-repair" };
      }
    }
  }
  const firstAttempt = reserveRerun(name);
  return { name, action: firstAttempt && (failure.pairedReruns ?? 0) === 0 ? "paired-rerun" : "diagnose" };
}

function reserveIssueRerun(issue, name) {
  const dir = join(checkout, ".onrails", "fix-rounds", String(issue));
  const key = createHash("sha256").update(name).digest("hex");
  mkdirSync(dir, { recursive: true });
  try {
    // Reserve before returning so simultaneous sweeps cannot both dispatch a rerun.
    writeFileSync(join(dir, key), "", { flag: "wx" });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

function requireExactShas(record) {
  if (!SHA.test(record.mainSha) || !SHA.test(record.headSha)) throw new Error("expected exact main and head SHAs");
}

/** Decide how many rounds to charge from a recorded comparison with main. */
export function decideFixRound(record, gateBaseline = new Map(), options = {}) {
  requireExactShas(record);
  const { currentMainSha = readMainSha(), reserveRerun = () => true } = options;
  const failures = record.failures.map((failure) => compare(record, failure, gateBaseline, { currentMainSha, reserveRerun }));
  return { rounds: failures.some(({ action }) => action === "fix") ? 1 : 0, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let errorCode = 2;
  try {
    const [file, ...extra] = process.argv.slice(2);
    if (!file || extra.length) throw new Error("usage: fix-round.mjs <record.json>");
    const record = readRecord(file);
    if (!Number.isSafeInteger(record.issue) || record.issue < 1) throw new Error("expected a positive issue number");
    if (!Array.isArray(record.failures) || !record.failures.every((failure) => hasText(failure?.name))) {
      throw new Error("expected failures with stable names");
    }
    requireExactShas(record);
    errorCode = 1;
    const gateBaseline = record.failures.some(({ baseline }) => baseline?.source === "gate") ? readBaseline() : undefined;
    const result = decideFixRound(record, gateBaseline, { reserveRerun: (name) => reserveIssueRerun(record.issue, name) });
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = errorCode;
  }
}
