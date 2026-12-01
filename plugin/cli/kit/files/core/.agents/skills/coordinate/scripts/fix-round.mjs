#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBaseline } from "./gate-tests.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CHECK = ["name", "runner", "checkVersion", "inputs", "command"];
const hasText = (value) => typeof value === "string" && value.trim().length > 0;

function matchesBaseline({ mainSha, headSha }, failure, gateBaseline) {
  const { baseline, name, signature } = failure;
  if (failure.uncertain || !baseline || !hasText(signature)) return false;
  if (baseline.mainSha !== mainSha || failure.headSha !== headSha) return false;
  if (!CHECK.every((key) => hasText(failure[key]) && failure[key] === baseline[key])) return false;
  return baseline.source === "reviewed" || baseline.source === "paired" ||
    (baseline.source === "gate" && baseline.result === "fail" && Boolean(gateBaseline.get(name)));
}

function compare({ mainSha, headSha }, failure, gateBaseline) {
  const { baseline, name, signature, repairIssue } = failure;
  if (matchesBaseline({ mainSha, headSha }, failure, gateBaseline)) {
    if (baseline.result === "pass") return { name, action: "fix" };
    if (baseline.result === "fail" && hasText(baseline.signature)) {
      if (["introduced", "worse", "broken-promise"].includes(failure.finding)) return { name, action: "fix" };
      if (baseline.signature === signature) {
        return hasText(repairIssue) ? { name, action: "link-repair", repairIssue } : { name, action: "open-repair" };
      }
    }
  }
  return { name, action: (failure.pairedReruns ?? 0) === 0 ? "paired-rerun" : "diagnose" };
}

/** Decide how many rounds to charge from a recorded comparison with main. */
export function decideFixRound(record, gateBaseline = new Map()) {
  if (!SHA.test(record.mainSha) || !SHA.test(record.headSha)) throw new Error("expected exact main and head SHAs");
  const failures = record.failures.map((failure) => compare(record, failure, gateBaseline));
  return { rounds: failures.some(({ action }) => action === "fix") ? 1 : 0, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [file, ...extra] = process.argv.slice(2);
    if (!file || extra.length) throw new Error("usage: fix-round.mjs <record.json>");
    const record = JSON.parse(readFileSync(file, "utf8"));
    const gateBaseline = record.failures.some(({ baseline }) => baseline?.source === "gate") ? readBaseline() : undefined;
    process.stdout.write(JSON.stringify(decideFixRound(record, gateBaseline)) + "\n");
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}
