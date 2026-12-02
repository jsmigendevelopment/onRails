#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBaseline } from "./gate-tests.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CHECK = ["name", "runner", "checkVersion", "inputs", "command"];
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

  let ref = "refs/heads/main";
  if (remotes.stdout.split(/\r?\n/).includes("origin")) {
    // The cached origin/HEAD can still point at the previous default branch.
    const upstream = git(["ls-remote", "--symref", "--exit-code", "origin", "HEAD"]);
    if (upstream.status !== 0) return undefined;
    const source = /^ref: (refs\/heads\/[^\t\r\n]+)\tHEAD$/m.exec(upstream.stdout)?.[1];
    if (!source || git(["check-ref-format", source]).status !== 0) return undefined;
    ref = `refs/remotes/origin/${source.slice("refs/heads/".length)}`;
    const fetched = git([
      "fetch", "--no-tags", "--no-prune", "--no-prune-tags", "--no-recurse-submodules",
      "--no-auto-maintenance", "--no-write-fetch-head", "--refmap=", "origin", `+${source}:${ref}`,
    ]);
    if (fetched.status !== 0) return undefined;
  }
  const tip = git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]);
  const sha = tip.stdout?.trim();
  return tip.status === 0 && SHA.test(sha) ? sha : undefined;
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

/** Decide how many rounds to charge from a recorded comparison with main. */
export function decideFixRound(record, gateBaseline = new Map(), options = {}) {
  const { currentMainSha = readMainSha(), reserveRerun = () => true } = options;
  if (!SHA.test(record.mainSha) || !SHA.test(record.headSha)) throw new Error("expected exact main and head SHAs");
  const failures = record.failures.map((failure) => compare(record, failure, gateBaseline, { currentMainSha, reserveRerun }));
  return { rounds: failures.some(({ action }) => action === "fix") ? 1 : 0, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [file, ...extra] = process.argv.slice(2);
    if (!file || extra.length) throw new Error("usage: fix-round.mjs <record.json>");
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (!Number.isSafeInteger(record.issue) || record.issue < 1) throw new Error("expected a positive issue number");
    if (!Array.isArray(record.failures) || !record.failures.every((failure) => hasText(failure?.name))) {
      throw new Error("expected failures with stable names");
    }
    const gateBaseline = record.failures.some(({ baseline }) => baseline?.source === "gate") ? readBaseline() : undefined;
    const result = decideFixRound(record, gateBaseline, { reserveRerun: (name) => reserveIssueRerun(record.issue, name) });
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}
