#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  // Use the coordinator's checkout even when invoked from the head or with inherited Git overrides.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" });
  const git = (args, encoding = "utf8") => spawnSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
    cwd: checkout, env, encoding, stdio: ["ignore", "pipe", "ignore"], timeout: 5000, killSignal: "SIGKILL",
  });

  const remotes = git(["remote"]);
  if (remotes.error || remotes.status !== 0) return undefined;

  const origin = "refs/remotes/origin/";
  const hasOrigin = remotes.stdout.split("\n").includes("origin");
  const namespace = hasOrigin ? origin : "refs/heads/";
  let ref = namespace + (hasOrigin ? "HEAD" : "main");
  let symbolic = git(["symbolic-ref", "-q", ref], "buffer");
  if (hasOrigin && !symbolic.error && symbolic.status === 1) {
    // A non-symbolic origin/HEAD can be absent or a direct ref. Only absence permits fallback.
    const head = git(["show-ref", "--verify", "--quiet", "--", ref]);
    if (head.error || (head.status !== 0 && head.status !== 1)) return undefined;
    if (head.status === 1) {
      ref = origin + "main";
      symbolic = git(["symbolic-ref", "-q", ref], "buffer");
    }
  }
  if (symbolic.error || (symbolic.status !== 0 && symbolic.status !== 1)) return undefined;
  let target = ref;
  if (symbolic.status === 0) {
    try {
      const line = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(symbolic.stdout);
      if (!line.endsWith("\n")) return undefined;
      target = line.slice(0, -1);
    } catch {
      return undefined; // A replacement character could name a different ref.
    }
  }
  if (!target.startsWith(namespace)) return undefined;

  // Verify the full ref exists before rev-parse can consider a look-alike tag.
  const tip = git(["show-ref", "--verify", "--hash", "--", target]);
  const sha = tip.stdout?.trim();
  if (tip.error || tip.status !== 0 || !SHA.test(sha)) return undefined;
  if (symbolic.status === 0) {
    const commit = git(["rev-parse", "--verify", `${target}^{commit}`]);
    return !commit.error && commit.status === 0 && commit.stdout.trim() === sha ? sha : undefined;
  }
  const object = git(["cat-file", "-t", sha]);
  return !object.error && object.status === 0 && object.stdout.trim() === "commit" ? sha : undefined;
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

function compare(record, failure, { gateBaseline, matchedGateFailures, currentMainSha, reserveRerun }) {
  const { baseline, name, signature, repairIssue } = failure;
  if (record.mainSha === currentMainSha && matchesBaseline(record, failure, gateBaseline)) {
    if (baseline.result === "pass") return { name, action: "fix" };
    if (baseline.result === "fail" && hasText(baseline.signature)) {
      if (["introduced", "worse", "broken-promise"].includes(failure.finding)) return { name, action: "fix" };
      if (baseline.signature === signature) {
        if (baseline.source === "gate") {
          // The gate can account for only one occurrence of each failure.
          if (matchedGateFailures.has(name)) return { name, action: "fix" };
          matchedGateFailures.add(name);
        }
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
  if (![record.mainSha, record.headSha].every((sha) => typeof sha === "string" && SHA.test(sha))) {
    throw new Error("expected exact main and head SHAs");
  }
}

/** Decide how many rounds to charge from a recorded comparison with main. */
export function decideFixRound(record, gateBaseline = new Map(), options = {}) {
  requireExactShas(record);
  const { currentMainSha = readMainSha(), reserveRerun = () => true } = options;
  const comparison = { gateBaseline, matchedGateFailures: new Set(), currentMainSha, reserveRerun };
  const failures = record.failures.map((failure) => compare(record, failure, comparison));
  if (failures.some(({ action }) => action === "fix")) return { rounds: 1, failures };
  const pending = failures.some(({ action }) => action === "paired-rerun" || action === "diagnose");
  return { rounds: pending ? null : 0, failures };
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
