#!/usr/bin/env node
// Timing baseline from main at 3c0a7cf6. The original comparison shares the candidate reader.
// The unfenced comparison pins the reader to the same revision.
// Check one issue body from a file or stdin. Exit 1 for missing fields, or 2 for a usage or read error.
import { readFileSync } from "node:fs";
const pinned = new URL(import.meta.url).searchParams.has("pinned");
const { plainIssueBody, readAcs } = pinned
  ? await import("./issue-readiness-main-reader.mjs")
  : await import("../../../.agents/skills/issues/scripts/check-gate-acs.mjs");

const USAGE = "Usage: node check-issue-readiness.mjs [<body-file>|-]";
const WHEN_THEN = /^WHEN[*_`]*\s+\S.*?\s[*_`]*THEN[*_`]*\s+\S/i;
const SCOPE = /^(?:out[ -]of[ -]scope|not in scope|non-goals?)(?:\s*:\s*(.*))?$/i;
const READINESS = { readiness: true };

function hasScope(body) {
  let inScope = false;
  for (const line of plainIssueBody(body, READINESS).split(/\r?\n/)) {
    const heading = /^\s{0,3}#{1,6}[ \t]+(.*)$/.exec(line);
    const text = (heading ? heading[1].replace(/[ \t]+#+[ \t]*$/, "") : line).trim()
      .replace(/^(?:[-*+]|\d+[.)])(?:\s+|$)/, "").replace(/^\[[ xX]\](?:\s+|$)/, "").replace(/[*_`]/g, "").trim();
    const scope = SCOPE.exec(text);
    if (scope?.[1]?.trim()) return true;
    if (heading || scope) inScope = Boolean(scope);
    else if (inScope && /[^\s-]/.test(text)) return true;
  }
  return false;
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (args.length > 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  let body;
  try {
    body = readFileSync(args.length && args[0] !== "-" ? args[0] : 0, "utf8").replaceAll("\r\n", "\n");
  } catch (error) {
    process.stderr.write(`check-issue-readiness: could not read the issue body (${error.code}).\n`);
    return 2;
  }

  const missing = [];
  if (!readAcs(body, READINESS).some((ac) => WHEN_THEN.test(ac.text))) {
    missing.push("Missing acceptance checks. Add AC-<issue>-<n>: WHEN <situation> THEN <result>.");
  }
  if (!hasScope(body)) missing.push("Missing out-of-scope line. Write what this issue excludes.");
  if (missing.length) process.stderr.write(`${missing.join("\n")}\n`);
  return Number(missing.length > 0);
}

process.exitCode = main(process.argv.slice(2));
