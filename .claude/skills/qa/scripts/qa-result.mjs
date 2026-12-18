#!/usr/bin/env node
// Turns before-merge QA runs into the QA comment's first lines (#2419). Each check reads pass, fail, flaky or not run:
// a fail and a pass on the same head is flaky, never a pass. "QA: pass" is printed only when every check passed.
//   node .agents/skills/qa/scripts/qa-result.mjs < runs.json
//   runs.json: {"sha": "<full head sha>", "checks": [{"id": "AC-12-3", "runs": ["fail", "pass"]}]}
import { readFileSync } from "node:fs";

const AC_ID = /^AC-[0-9]+(?:-[0-9]+)?$/;
const RUNS = ["pass", "fail"];

/** pass, fail, flaky or not run, from one check's runs in order. */
function status(runs) {
  if (runs.length === 0) return "not run";
  if (runs.every((run) => run === "pass")) return "pass";
  return runs.every((run) => run === "fail") ? "fail" : "flaky";
}

function parse(input) {
  const { sha, checks } = input ?? {};
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error("sha must be the full head sha");
  if (!Array.isArray(checks)) throw new Error("checks must be a list");
  const seen = new Set();
  for (const check of checks) {
    if (typeof check?.id !== "string" || !AC_ID.test(check.id)) throw new Error("each check needs an id like AC-<issue>-<n>");
    if (seen.has(check.id)) throw new Error(`${check.id} is listed twice`);
    seen.add(check.id);
    if (!Array.isArray(check.runs) || !check.runs.every((run) => RUNS.includes(run))) {
      throw new Error(`${check.id}: runs must be a list of pass and fail, in the order they ran`);
    }
  }
  return { sha, checks };
}

/** The QA comment's first line and one line per check. */
function report(input) {
  const { sha, checks } = parse(input);
  const rows = checks.map(({ id, runs }) => {
    const result = status(runs);
    return result === "flaky" ? `${id}: flaky · runs: ${runs.join(", ")}` : `${id}: ${result}`;
  });
  const passed = checks.length > 0 && checks.every(({ runs }) => status(runs) === "pass");
  return [`QA: ${passed ? "pass" : "fail"} @ ${sha}`, ...rows].join("\n");
}

function main(args) {
  if (args.length > 0) {
    process.stderr.write("usage: qa-result.mjs < runs.json\n");
    return 2;
  }
  process.stdout.write(`${report(JSON.parse(readFileSync(0, "utf8")))}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`qa-result: ${error.message}\n`);
  process.exitCode = 1;
}
